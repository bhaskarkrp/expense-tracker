package expo.modules.expensecapture

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Telephony
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Everything here runs on the phone only. Captured messages are queued in
 * private SharedPreferences until the app (JS side) reads and acknowledges them.
 */
object CaptureStore {
  private const val PREFS = "expense_capture_queue"
  private const val KEY = "queue"
  private const val MAX = 500

  /** Called when a new item is queued, so an open app can refresh immediately. */
  val listeners = CopyOnWriteArraySet<() -> Unit>()

  @Synchronized
  fun add(ctx: Context, source: String, sender: String, body: String, timestamp: Long) {
    val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val arr = JSONArray(prefs.getString(KEY, "[]"))
    val id = "$source|$timestamp|${body.hashCode()}"
    for (i in 0 until arr.length()) {
      if (arr.getJSONObject(i).optString("id") == id) return
    }
    arr.put(
      JSONObject()
        .put("id", id)
        .put("source", source)
        .put("sender", sender)
        .put("body", body)
        .put("timestamp", timestamp)
    )
    val out = JSONArray()
    val start = maxOf(0, arr.length() - MAX)
    for (i in start until arr.length()) out.put(arr.get(i))
    prefs.edit().putString(KEY, out.toString()).commit()
    listeners.forEach { runCatching { it() } }
  }

  @Synchronized
  fun peek(ctx: Context): List<Map<String, Any>> {
    val arr = JSONArray(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]"))
    return (0 until arr.length()).map { i ->
      val o = arr.getJSONObject(i)
      mapOf(
        "id" to o.getString("id"),
        "source" to o.getString("source"),
        "sender" to o.getString("sender"),
        "body" to o.getString("body"),
        "timestamp" to o.getLong("timestamp").toDouble()
      )
    }
  }

  @Synchronized
  fun ack(ctx: Context, ids: List<String>) {
    val prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val arr = JSONArray(prefs.getString(KEY, "[]"))
    val keep = JSONArray()
    for (i in 0 until arr.length()) {
      val o = arr.getJSONObject(i)
      if (o.getString("id") !in ids) keep.put(o)
    }
    prefs.edit().putString(KEY, keep.toString()).commit()
  }
}

/** Light-weight check used only to decide whether to store / notify. Full parsing happens in JS. */
object QuickParse {
  private val amount = Regex("""(?:Rs\.?|INR|₹)\s*([\d,]+(?:\.\d{1,2})?)""", RegexOption.IGNORE_CASE)
  private val amountNoCurrency = Regex("""(?:debited|deducted)\s+(?:by|for|with)\s+([\d,]+(?:\.\d{1,2})?)""", RegexOption.IGNORE_CASE)
  private val debit = Regex("""\b(debited|spent|sent|paid|withdrawn|purchase|txn of|transaction of|charged|deducted)\b""", RegexOption.IGNORE_CASE)
  private val skip = Regex(
    """\b(OTP|one[- ]time password|verification code|declined|failed|unsuccessful|will be debited|to be debited|is due|due on|requested|mandate|reversed|received|refund)\b""",
    RegexOption.IGNORE_CASE
  )

  fun looksFinancial(body: String) = amount.containsMatchIn(body) || amountNoCurrency.containsMatchIn(body)

  fun debitAmount(body: String): String? {
    if (skip.containsMatchIn(body) || !debit.containsMatchIn(body)) return null
    val m = amount.find(body) ?: amountNoCurrency.find(body) ?: return null
    return m.groupValues[1]
  }
}

object Notifier {
  private const val CHANNEL = "transactions"
  private const val SCHEME = "expensetracker"

  fun notifyDebit(ctx: Context, amount: String) {
    val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= 26) {
      nm.createNotificationChannel(
        NotificationChannel(CHANNEL, "New payments", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Asks you to log or split each payment"
        }
      )
    }
    if (Build.VERSION.SDK_INT >= 33 &&
      ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) return

    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("$SCHEME://review"))
      .setPackage(ctx.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val pending = PendingIntent.getActivity(
      ctx, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(ctx, CHANNEL) else Notification.Builder(ctx)
    val notification = builder
      .setSmallIcon(R.drawable.ic_stat_payment)
      .setContentTitle("₹$amount paid. Log or split it?")
      .setContentText("Tap to add it to your expenses")
      .setAutoCancel(true)
      .setContentIntent(pending)
      .build()
    // Same amount from SMS + payment app notification replaces instead of stacking.
    nm.notify(("amt:" + amount.replace(",", "")).hashCode(), notification)
  }
}

class SmsReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
    val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
    // Long SMS arrive in several parts: join them per sender.
    for ((sender, parts) in messages.groupBy { it.originatingAddress ?: "" }) {
      val body = parts.joinToString("") { it.messageBody ?: "" }
      if (!QuickParse.looksFinancial(body)) continue
      CaptureStore.add(ctx, "sms", sender, body, parts.first().timestampMillis)
      QuickParse.debitAmount(body)?.let { Notifier.notifyDebit(ctx, it) }
    }
  }
}

class PaymentNotificationListener : NotificationListenerService() {
  companion object {
    // Payment and bank apps only. Notifications from all other apps are ignored.
    val PAYMENT_APPS = setOf(
      "com.google.android.apps.nbu.paisa.user", // Google Pay
      "com.phonepe.app",                        // PhonePe
      "net.one97.paytm",                        // Paytm
      "in.org.npci.upiapp",                     // BHIM
      "com.dreamplug.androidapp",               // CRED
      "indwin.c3.shareapp",                     // slice
      "com.sbi.lotusintouch",                   // SBI YONO
      "com.sbi.upi",                            // BHIM SBI Pay
      "com.snapwork.hdfc",                      // HDFC Bank
      "com.enstage.wibmo.hdfc",                 // HDFC PayZapp
      "com.csam.icici.bank.imobile",            // ICICI iMobile
      "com.axis.mobile",                        // Axis
      "com.msf.kbank.mobile",                   // Kotak
      "money.jupiter",                          // Jupiter
      "com.epifi.paisa",                        // Fi
      "com.naviapp"                             // Navi
    )
  }

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    val pkg = sbn.packageName
    if (pkg == packageName || pkg !in PAYMENT_APPS) return
    val extras = sbn.notification.extras
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
    val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
      ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString() ?: ""
    val body = listOf(title, text).filter { it.isNotBlank() }.joinToString("\n")
    if (!QuickParse.looksFinancial(body)) return
    CaptureStore.add(this, "notification:$pkg", pkg, body, sbn.postTime)
    QuickParse.debitAmount(body)?.let { Notifier.notifyDebit(this, it) }
  }
}
