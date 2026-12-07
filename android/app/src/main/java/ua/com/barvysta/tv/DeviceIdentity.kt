package ua.com.barvysta.tv

import android.content.Context
import java.util.UUID

/**
 * The device id and the device token, kept in the app's SharedPreferences.
 * Clearing WebView storage does not touch them, so the TV stays paired.
 */
@android.annotation.SuppressLint("ApplySharedPref") // commit(): the token must be on disk before a power cut
class DeviceIdentity(context: Context) {
    private val prefs = context.getSharedPreferences("barvysta_device", Context.MODE_PRIVATE)

    @get:Synchronized
    val deviceId: String
        get() {
            prefs.getString(KEY_ID, null)?.let { return it }
            val id = UUID.randomUUID().toString()
            prefs.edit().putString(KEY_ID, id).commit()
            return id
        }

    var token: String?
        get() = prefs.getString(KEY_TOKEN, null)
        set(value) {
            val e = prefs.edit()
            if (value.isNullOrEmpty()) e.remove(KEY_TOKEN) else e.putString(KEY_TOKEN, value)
            e.commit()
        }

    var overlayAsked: Boolean
        get() = prefs.getBoolean(KEY_OVERLAY_ASKED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_OVERLAY_ASKED, value).apply()
        }

    private companion object {
        const val KEY_ID = "device_id"
        const val KEY_TOKEN = "device_token"
        const val KEY_OVERLAY_ASKED = "overlay_asked"
    }
}
