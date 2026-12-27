package com.coinfloat.app.sync

import android.annotation.SuppressLint
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.coinfloat.app.market.HttpClients
import okhttp3.FormBody
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.security.KeyStore
import java.util.Base64
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Pure-JVM AES-256-GCM codec shared between Android runtime (minSdk 26+) and JVM unit tests.
 * Uses [java.util.Base64] and JCA [Cipher] with randomized 12-byte IVs prepended to the ciphertext+tag.
 */
object AesGcmCodec {
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128
    private const val MIN_BYTES = IV_BYTES + (TAG_BITS / 8)

    fun encrypt(key: SecretKey, plaintext: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        require(iv != null && iv.size == IV_BYTES) { "Unexpected GCM IV length: ${iv?.size}" }
        val ciphertext = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
        val combined = ByteArray(iv.size + ciphertext.size)
        System.arraycopy(iv, 0, combined, 0, iv.size)
        System.arraycopy(ciphertext, 0, combined, iv.size, ciphertext.size)
        return Base64.getEncoder().encodeToString(combined)
    }

    fun decrypt(key: SecretKey, encoded: String): String? =
        runCatching { decryptOrThrowProvider(key, encoded) }.getOrNull()

    /** Rethrows transient Android Keystore HAL [java.security.ProviderException] so callers can keep the session blob. */
    internal fun decryptOrThrowProvider(key: SecretKey, encoded: String): String? {
        return try {
            val combined = Base64.getDecoder().decode(encoded)
            if (combined.size < MIN_BYTES) return null
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, combined, 0, IV_BYTES))
            val plain = cipher.doFinal(combined, IV_BYTES, combined.size - IV_BYTES)
            String(plain, Charsets.UTF_8)
        } catch (e: java.security.ProviderException) {
            throw e
        } catch (_: Exception) {
            null
        }
    }
}

/**
 * Stores the Firebase auth session (uid, email, refresh token) encrypted with a device-bound
 * Android Keystore AES-256-GCM key so the refresh token never persists in WebView localStorage
 * and never travels back to WebView JS after sign-in.
 */
object SecureAuthStore {
    const val PREFS_NAME = "cf_auth_secure"
    private const val KEY_ALIAS = "coinfloat_auth_refresh_v1"
    private const val KEYSTORE_TYPE = "AndroidKeyStore"
    private const val PREF_BLOB = "session_enc"
    private const val MAX_JSON_BYTES = 16_384

    // Public Firebase Web API key (same identifier as assets/cloud.js; Firestore rules enforce access).
    private const val FIREBASE_API_KEY = "AIzaSyBzDU7R3JyPdctau4NULMQdPypSQwnd3dY"
    private const val TOKEN_URL = "https://securetoken.googleapis.com/v1/token?key=$FIREBASE_API_KEY"
    private val INVALID_TOKEN_RE = Regex("TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND")

    data class AuthSession(val uid: String, val email: String, val refresh: String)
    data class RefreshResult(val ok: Boolean, val payload: String)

    /** Testable seam for Keystore + SharedPreferences. */
    interface Backend {
        fun getOrCreateKey(): SecretKey
        fun deleteKey()
        fun readBlob(): String?
        fun writeBlob(value: String?): Boolean
    }

    private val lock = Any()
    private val refreshLock = Any()

    /** The whole token exchange, name lookup to last byte, like the page's own requests (cloud.js, 20 s). */
    const val TOKEN_CALL_LIMIT_MS = 20_000L

    /**
     * The shared client limits each connect and each read, not the call: a name lookup that hangs on a broken network
     * (OkHttp gives it no limit) or an answer that trickles in kept [refreshToken] blocked, holding [refreshLock], and
     * the page's sign-in check (cloud.js nativeRefresh, which has no limit of its own) waited on it with every sync.
     */
    internal fun tokenClient(base: OkHttpClient, limitMs: Long = TOKEN_CALL_LIMIT_MS): OkHttpClient =
        base.newBuilder().callTimeout(limitMs, TimeUnit.MILLISECONDS).build()

    private val tokenHttp: OkHttpClient by lazy { tokenClient(HttpClients.shared) }

    // Android's AOSP JSONObject.optString returns literal "null" for JSON null; guard with isNull().
    private fun JSONObject.optNonNullString(key: String): String =
        if (isNull(key)) "" else optString(key, "")

    private class AndroidBackend(context: Context) : Backend {
        private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

        override fun getOrCreateKey(): SecretKey {
            val ks = KeyStore.getInstance(KEYSTORE_TYPE).apply { load(null) }
            (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
            val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_TYPE)
            val spec = KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build()
            gen.init(spec)
            return gen.generateKey()
        }

        override fun deleteKey() {
            runCatching {
                val ks = KeyStore.getInstance(KEYSTORE_TYPE).apply { load(null) }
                if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS)
            }
        }

        override fun readBlob(): String? = prefs.getString(PREF_BLOB, null)

        @SuppressLint("ApplySharedPref")
        override fun writeBlob(value: String?): Boolean {
            val ed = prefs.edit()
            if (value == null) ed.remove(PREF_BLOB) else ed.putString(PREF_BLOB, value)
            return ed.commit()
        }
    }

    fun readSession(context: Context): AuthSession? = readSession(AndroidBackend(context))

    fun readPublicSessionJson(context: Context): String {
        val s = readSession(context) ?: return ""
        return JSONObject()
            .put("uid", s.uid)
            .put("email", s.email)
            .toString()
    }

    fun saveSessionJson(context: Context, json: String?): Boolean {
        val raw = json.orEmpty()
        if (raw.isEmpty() || raw.length > MAX_JSON_BYTES) return false
        val o = runCatching { JSONObject(raw) }.getOrNull() ?: return false
        val uid = o.optNonNullString("uid").trim()
        val email = o.optNonNullString("email").trim()
        val refresh = o.optNonNullString("refresh").trim()
        if (uid.isEmpty() || refresh.isEmpty()) return false
        return saveSession(AndroidBackend(context), AuthSession(uid, email, refresh))
    }

    fun clear(context: Context) {
        clear(AndroidBackend(context))
    }

    private sealed interface ReadResult {
        data class Ok(val session: AuthSession) : ReadResult
        data object Empty : ReadResult
        data object KeystoreUnavailable : ReadResult
    }

    internal fun readSession(backend: Backend): AuthSession? =
        (readSessionResult(backend) as? ReadResult.Ok)?.session

    private fun readSessionResult(backend: Backend): ReadResult = synchronized(lock) {
        val blob = backend.readBlob() ?: return ReadResult.Empty
        // A Keystore that fails to hand out the key (busy right after boot, a one-off error) is not a broken session:
        // keep the blob and try again next time, instead of signing the user out for good.
        val key = runCatching { backend.getOrCreateKey() }.getOrNull() ?: return ReadResult.KeystoreUnavailable
        val plain = try {
            AesGcmCodec.decryptOrThrowProvider(key, blob)
        } catch (_: java.security.ProviderException) {
            return ReadResult.KeystoreUnavailable
        }
        if (plain == null) {
            // Corrupted ciphertext or invalidated Keystore key: wipe safely so the user can sign in cleanly.
            backend.writeBlob(null)
            return ReadResult.Empty
        }
        val o = runCatching { JSONObject(plain) }.getOrNull()
        val uid = o?.optNonNullString("uid").orEmpty().trim()
        val email = o?.optNonNullString("email").orEmpty().trim()
        val refresh = o?.optNonNullString("refresh").orEmpty().trim()
        if (uid.isEmpty() || refresh.isEmpty()) {
            backend.writeBlob(null)
            return ReadResult.Empty
        }
        ReadResult.Ok(AuthSession(uid, email, refresh))
    }

    internal fun saveSession(backend: Backend, session: AuthSession): Boolean = synchronized(lock) {
        if (session.uid.isBlank() || session.refresh.isBlank()) return false
        val payload = JSONObject()
            .put("uid", session.uid.trim())
            .put("email", session.email.trim())
            .put("refresh", session.refresh.trim())
            .toString()
        val encrypted = runCatching {
            AesGcmCodec.encrypt(backend.getOrCreateKey(), payload)
        }.getOrElse {
            // Recover once if the existing Keystore key was invalidated by OS/lockscreen changes.
            backend.deleteKey()
            runCatching { AesGcmCodec.encrypt(backend.getOrCreateKey(), payload) }.getOrNull()
        } ?: return false
        backend.writeBlob(encrypted)
    }

    internal fun clear(backend: Backend) = synchronized(lock) {
        backend.writeBlob(null)
    }

    internal fun clearIfMatches(backend: Backend, expected: AuthSession): Boolean = synchronized(lock) {
        val cur = readSession(backend)
        if (cur == null || cur.uid != expected.uid || cur.refresh != expected.refresh) return false
        backend.writeBlob(null)
        true
    }

    internal fun rotateRefreshIfMatches(backend: Backend, expected: AuthSession, newRefresh: String): Boolean =
        synchronized(lock) {
            if (newRefresh.isBlank()) return false
            val cur = readSession(backend)
            if (cur == null || cur.uid != expected.uid || cur.refresh != expected.refresh) return false
            saveSession(backend, cur.copy(refresh = newRefresh.trim()))
        }

    /**
     * Exchanges the Keystore-protected refresh token for a short-lived Firebase ID token on a background thread.
     * Serialized via [refreshLock] and guarded with CAS checks so concurrent sign-out / account switches
     * can never resurrect a signed-out session or wipe a newer account.
     */
    fun refreshToken(context: Context): RefreshResult = synchronized(refreshLock) {
        val backend = AndroidBackend(context)
        val session = when (val r = readSessionResult(backend)) {
            is ReadResult.Ok -> r.session
            ReadResult.Empty -> return RefreshResult(false, JSONObject().put("invalid", true).toString())
            ReadResult.KeystoreUnavailable -> return RefreshResult(
                false,
                JSONObject().put("invalid", false).put("error", "KEYSTORE").toString()
            )
        }
        val form = FormBody.Builder()
            .add("grant_type", "refresh_token")
            .add("refresh_token", session.refresh)
            .build()
        val req = Request.Builder().url(TOKEN_URL).post(form).build()
        try {
            tokenHttp.newCall(req).execute().use { resp ->
                val body = resp.body?.string().orEmpty()
                val j = runCatching { JSONObject(body) }.getOrElse { JSONObject() }
                if (!resp.isSuccessful) {
                    val errMsg = j.optJSONObject("error")?.optNonNullString("message").orEmpty()
                    val invalid = resp.code == 400 && INVALID_TOKEN_RE.containsMatchIn(errMsg)
                    if (invalid) clearIfMatches(backend, session)
                    return RefreshResult(
                        false,
                        JSONObject()
                            .put("invalid", invalid)
                            .put("error", errMsg.ifEmpty { "HTTP ${resp.code}" })
                            .toString()
                    )
                }
                val idToken = j.optNonNullString("id_token")
                if (idToken.isEmpty()) {
                    return RefreshResult(false, JSONObject().put("invalid", false).put("error", "EMPTY_TOKEN").toString())
                }
                val expiresIn = j.optNonNullString("expires_in").toLongOrNull() ?: 3600L
                val rotated = j.optNonNullString("refresh_token").trim()
                if (rotated.isNotEmpty() && rotated != session.refresh) {
                    rotateRefreshIfMatches(backend, session, rotated)
                }
                RefreshResult(
                    true,
                    JSONObject()
                        .put("id_token", idToken)
                        .put("expires_in", expiresIn)
                        .toString()
                )
            }
        } catch (e: Exception) {
            RefreshResult(false, failurePayload(e))
        }
    }

    /**
     * A token exchange that did not get an answer. It never signs the user out. A lost or timed-out connection is marked
     * `offline`, as the page's own fetch failures are (cloud.js offline()): the app's sync used to read it as any other
     * failure, so it showed "로그인을 확인하지 못했어요" where the web says it is offline, and went on to ask for a token
     * once more for each document still to sync.
     */
    internal fun failurePayload(e: Exception): String = JSONObject()
        .put("invalid", false)
        .put("offline", e is java.io.IOException)
        .put("error", e.message ?: "NETWORK")
        .toString()
}
