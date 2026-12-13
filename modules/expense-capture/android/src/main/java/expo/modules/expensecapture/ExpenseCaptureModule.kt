package expo.modules.expensecapture

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ExpenseCaptureModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("React context is not available")

  private var listener: (() -> Unit)? = null

  private fun open(intent: Intent) {
    context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  override fun definition() = ModuleDefinition {
    Name("ExpenseCapture")

    Events("onCapture")

    OnStartObserving("onCapture") {
      val l = { this@ExpenseCaptureModule.sendEvent("onCapture", mapOf<String, Any>()) }
      listener = l
      CaptureStore.listeners.add(l)
    }

    OnStopObserving("onCapture") {
      listener?.let { CaptureStore.listeners.remove(it) }
      listener = null
    }

    Function("getQueued") {
      CaptureStore.peek(context)
    }

    Function("ackQueued") { ids: List<String> ->
      CaptureStore.ack(context, ids)
    }

    /** Bank-like SMS from the inbox received after `sinceMs`, oldest first. Needs READ_SMS. */
    AsyncFunction("readSmsInbox") { sinceMs: Double, limit: Int ->
      val out = mutableListOf<Map<String, Any>>()
      context.contentResolver.query(
        Uri.parse("content://sms/inbox"),
        arrayOf("_id", "address", "body", "date"),
        "date > ?",
        arrayOf(sinceMs.toLong().toString()),
        "date ASC"
      )?.use { c ->
        while (c.moveToNext() && out.size < limit) {
          val body = c.getString(2) ?: continue
          if (!QuickParse.looksFinancial(body)) continue
          out.add(
            mapOf(
              "id" to "inbox|" + c.getLong(0),
              "sender" to (c.getString(1) ?: ""),
              "body" to body,
              "timestamp" to c.getLong(3).toDouble()
            )
          )
        }
      }
      out
    }

    Function("isNotificationAccessGranted") {
      val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: ""
      enabled.contains(context.packageName)
    }

    Function("openNotificationAccessSettings") {
      open(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
    }

    Function("isIgnoringBatteryOptimizations") {
      val pm = context.getSystemService(PowerManager::class.java)
      pm?.isIgnoringBatteryOptimizations(context.packageName) ?: false
    }

    Function("requestIgnoreBatteryOptimizations") {
      try {
        open(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + context.packageName)))
      } catch (e: Exception) {
        open(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
      }
    }

    Function("openAppSettings") {
      open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.packageName)))
    }

    /** Proof for the user: false in private builds, where Android blocks all network access. */
    Function("hasInternetPermission") {
      context.packageManager.checkPermission(Manifest.permission.INTERNET, context.packageName) ==
        PackageManager.PERMISSION_GRANTED
    }

    /** Test helper: queue a fake SMS exactly like the receiver would (debug only from the Setup screen). */
    Function("simulateSms") { sender: String, body: String ->
      CaptureStore.add(context, "sms", sender, body, System.currentTimeMillis())
      QuickParse.debitAmount(body)?.let { Notifier.notifyDebit(context, it) }
    }
  }
}
