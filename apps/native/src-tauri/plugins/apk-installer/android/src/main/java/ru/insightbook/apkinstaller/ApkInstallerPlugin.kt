package ru.insightbook.apkinstaller

import android.app.Activity
import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.FileProvider
import androidx.core.app.NotificationManagerCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.tauri.annotation.Command
import app.tauri.annotation.Permission
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "postNotification")
    ],
)
class ApkInstallerPlugin(private val activity: Activity) : Plugin(activity) {

    @Command
    override fun requestPermissions(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            invoke.resolveObject(NotificationManagerCompat.from(activity).areNotificationsEnabled())
            return
        }

        super.requestPermissions(invoke)
    }

    @Command
    fun startSyncProgressNotification(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            SyncProgressService.start(
                activity,
                args.getString("title"),
                args.getString("body"),
                args.optInt("progress", 0),
            )
            invoke.resolveObject(true)
        } catch (e: Exception) {
            invoke.reject("Failed to start sync notification: ${e.message}")
        }
    }

    @Command
    fun updateSyncProgressNotification(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            SyncProgressService.update(
                activity,
                args.getString("title"),
                args.getString("body"),
                args.optInt("progress", 0),
            )
            invoke.resolveObject(true)
        } catch (e: Exception) {
            invoke.reject("Failed to update sync notification: ${e.message}")
        }
    }

    @Command
    fun stopSyncProgressNotification(invoke: Invoke) {
        try {
            SyncProgressService.stop(activity)
            invoke.resolveObject(true)
        } catch (e: Exception) {
            invoke.reject("Failed to stop sync notification: ${e.message}")
        }
    }

    @Command
    fun setSystemBarsTheme(invoke: Invoke) {
        try {
            val dark = invoke.getArgs().getBoolean("dark")
            activity.runOnUiThread {
                try {
                    val controller = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
                    // Android's "light appearance" means dark icons on a light background.
                    controller.isAppearanceLightStatusBars = !dark
                    controller.isAppearanceLightNavigationBars = !dark
                    invoke.resolveObject(true)
                } catch (e: Exception) {
                    invoke.reject("Failed to update system bars: ${e.message}")
                }
            }
        } catch (e: Exception) {
            invoke.reject("Invalid system bars theme: ${e.message}")
        }
    }

    @Command
    fun setImmersiveMode(invoke: Invoke) {
        try {
            val enabled = invoke.getArgs().getBoolean("enabled")
            activity.runOnUiThread {
                try {
                    val window = activity.window
                    val controller = WindowCompat.getInsetsController(window, window.decorView)

                    // Edge-to-edge: контент рисуется под системными панелями,
                    // либо возвращаем стандартную подгонку окна.
                    WindowCompat.setDecorFitsSystemWindows(window, !enabled)

                    if (enabled) {
                        // Полноэкранный режим: прячем статус-бар и навигацию,
                        // свайп от края временно показывает панели.
                        controller.systemBarsBehavior =
                            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        controller.hide(WindowInsetsCompat.Type.systemBars())
                    } else {
                        controller.show(WindowInsetsCompat.Type.systemBars())
                    }

                    invoke.resolveObject(true)
                } catch (e: Exception) {
                    invoke.reject("Failed to update immersive mode: ${e.message}")
                }
            }
        } catch (e: Exception) {
            invoke.reject("Invalid immersive mode args: ${e.message}")
        }
    }

    @Command
    fun setScreenOrientation(invoke: Invoke) {
        try {
            val mode = invoke.getArgs().optString("mode", "unspecified")
            activity.runOnUiThread {
                activity.requestedOrientation = when (mode) {
                    "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                    else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                }
                invoke.resolveObject(true)
            }
        } catch (e: Exception) {
            invoke.reject("Invalid screen orientation args: ${e.message}")
        }
    }

    private fun extractSigningCertificateDigests(pkgInfo: PackageInfo): Set<String> {
        val rawSignatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = pkgInfo.signingInfo ?: return emptySet()
            if (signingInfo.hasMultipleSigners()) {
                signingInfo.apkContentsSigners
            } else {
                signingInfo.signingCertificateHistory
            }
        } else {
            @Suppress("DEPRECATION")
            pkgInfo.signatures
        }
        val signatures = rawSignatures ?: return emptySet()

        val md = MessageDigest.getInstance("SHA-256")
        return signatures.map { sig ->
            md.reset()
            md.digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
        }.toSet()
    }

    private fun verifyApkSignatureMatchesApp(apk: File): String? {
        val pm = activity.packageManager
        val installedInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageInfo(
                activity.packageName,
                PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()),
            )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            @Suppress("DEPRECATION")
            pm.getPackageInfo(activity.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
            @Suppress("DEPRECATION")
            pm.getPackageInfo(activity.packageName, PackageManager.GET_SIGNATURES)
        }

        val rawArchiveInfo: PackageInfo? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageArchiveInfo(
                apk.absolutePath,
                PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()),
            )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            @Suppress("DEPRECATION")
            pm.getPackageArchiveInfo(apk.absolutePath, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
            @Suppress("DEPRECATION")
            pm.getPackageArchiveInfo(apk.absolutePath, PackageManager.GET_SIGNATURES)
        }
        val archiveInfo = rawArchiveInfo
            ?: return "Downloaded file is not a valid Android APK package"

        if (archiveInfo.packageName != activity.packageName) {
            return "APK package name mismatch (${archiveInfo.packageName})"
        }

        val installedDigests = extractSigningCertificateDigests(installedInfo)
        val archiveDigests = extractSigningCertificateDigests(archiveInfo)
        if (installedDigests.isEmpty() || archiveDigests.isEmpty()) {
            return "APK signing certificate could not be verified"
        }

        if (installedDigests.intersect(archiveDigests).isEmpty()) {
            return "APK signing certificate does not match installed application"
        }

        return null
    }

    @Command
    fun installApk(invoke: Invoke) {
        try {
            val path = invoke.getArgs().getString("path")
            val apk = File(path).canonicalFile
            val expectedDir = File(activity.cacheDir, "updates").canonicalFile
            val expectedFile = File(expectedDir, "update.apk").canonicalFile

            if (apk != expectedFile || !apk.isFile) {
                invoke.reject("Invalid APK update path")
                return
            }

            val signatureError = verifyApkSignatureMatchesApp(apk)
            if (signatureError != null) {
                apk.delete()
                invoke.reject(signatureError)
                return
            }

            val uri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                apk,
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            invoke.resolveObject(true)
        } catch (e: Exception) {
            invoke.reject("Failed to open APK installer: ${e.message}")
        }
    }

    private fun getOrCreateKeystoreSecretKey(): SecretKey {
        val keyAlias = "insight_book_auth_aes_gcm_v1"
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = keyStore.getEntry(keyAlias, null) as? KeyStore.SecretKeyEntry
        if (existing != null) {
            return existing.secretKey
        }

        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val spec = KeyGenParameterSpec.Builder(
            keyAlias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGenerator.init(spec)
        return keyGenerator.generateKey()
    }

    private fun securePrefs() =
        activity.applicationContext.getSharedPreferences("insight_book_secure_auth", Context.MODE_PRIVATE)

    @Command
    fun storeSecureSecret(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val key = args.getString("key")
            val value = args.getString("value")
            if (key.isNullOrBlank()) {
                invoke.reject("Missing secret key")
                return
            }

            val secretKey = getOrCreateKeystoreSecretKey()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, secretKey)
            val iv = cipher.iv
            val ciphertext = cipher.doFinal(value.toByteArray(StandardCharsets.UTF_8))
            val encoded = "${Base64.encodeToString(iv, Base64.NO_WRAP)}:${Base64.encodeToString(ciphertext, Base64.NO_WRAP)}"

            if (!securePrefs().edit().putString(key, encoded).commit()) {
                invoke.reject("Could not persist secure secret")
                return
            }
            invoke.resolveObject(true)
        } catch (e: Exception) {
            invoke.reject("Failed to store secure secret: ${e.message}")
        }
    }

    @Command
    fun loadSecureSecret(invoke: Invoke) {
        try {
            val key = invoke.getArgs().getString("key")
            val result = JSObject()
            if (key.isNullOrBlank()) {
                result.put("value", null)
                invoke.resolve(result)
                return
            }

            val encoded = securePrefs().getString(key, null)
            if (encoded.isNullOrBlank()) {
                result.put("value", null)
                invoke.resolve(result)
                return
            }

            val parts = encoded.split(":")
            if (parts.size != 2) {
                securePrefs().edit().remove(key).apply()
                result.put("value", null)
                invoke.resolve(result)
                return
            }

            val iv = Base64.decode(parts[0], Base64.NO_WRAP)
            val ciphertext = Base64.decode(parts[1], Base64.NO_WRAP)
            val secretKey = getOrCreateKeystoreSecretKey()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(128, iv))
            val plaintext = String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8)

            result.put("value", plaintext)
            invoke.resolve(result)
        } catch (e: Exception) {
            // Key invalidated or corrupted entry — clear and treat as signed out.
            try {
                val key = invoke.getArgs().optString("key", "")
                if (key.isNotBlank()) securePrefs().edit().remove(key).apply()
            } catch (_: Exception) {}
            val result = JSObject()
            result.put("value", null)
            invoke.resolve(result)
        }
    }

    @Command
    fun clearSecureSecret(invoke: Invoke) {
        try {
            val key = invoke.getArgs().getString("key")
            if (!key.isNullOrBlank() && !securePrefs().edit().remove(key).commit()) {
                invoke.reject("Could not remove secure secret")
                return
            }
            invoke.resolveObject(true)
        } catch (e: Exception) {
            invoke.reject("Failed to clear secure secret: ${e.message}")
        }
    }
}
