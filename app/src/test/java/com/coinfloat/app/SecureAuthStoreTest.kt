package com.coinfloat.app

import com.coinfloat.app.sync.AesGcmCodec
import com.coinfloat.app.sync.SecureAuthStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

class SecureAuthStoreTest {

    private fun newAesKey(): SecretKey =
        KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    private class FakeBackend(private var key: SecretKey) : SecureAuthStore.Backend {
        var blob: String? = null
        var keyDeleted = 0
        override fun getOrCreateKey(): SecretKey = key
        override fun deleteKey() {
            keyDeleted++
            key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        }
        override fun readBlob(): String? = blob
        override fun writeBlob(value: String?): Boolean {
            blob = value
            return true
        }
        fun rotateKeyWithoutReencrypting(next: SecretKey) { key = next }
    }

    @Test
    fun aesGcmRoundTripAndUniqueIv() {
        val key = newAesKey()
        val c1 = AesGcmCodec.encrypt(key, "refresh-token-secret")
        val c2 = AesGcmCodec.encrypt(key, "refresh-token-secret")
        assertNotEquals("fresh IV must be used each time", c1, c2)
        assertEquals("refresh-token-secret", AesGcmCodec.decrypt(key, c1))
        assertEquals("refresh-token-secret", AesGcmCodec.decrypt(key, c2))
    }

    @Test
    fun aesGcmRejectsTamperedTruncatedOrWrongKey() {
        val k1 = newAesKey()
        val k2 = newAesKey()
        val cipher = AesGcmCodec.encrypt(k1, "secret")
        assertNull(AesGcmCodec.decrypt(k2, cipher))
        val flipped = cipher.substring(0, cipher.length - 2) + if (cipher.endsWith("A=")) "B=" else "A="
        assertNull(AesGcmCodec.decrypt(k1, flipped))
        assertNull(AesGcmCodec.decrypt(k1, "short"))
        assertNull(AesGcmCodec.decrypt(k1, "!!!not-base64!!!"))
    }

    @Test
    fun storeRoundTripEncryptsAtRestAndClears() {
        val backend = FakeBackend(newAesKey())
        val saved = SecureAuthStore.saveSession(
            backend,
            SecureAuthStore.AuthSession(uid = "uid-123", email = "user@example.com", refresh = "rt-secret-999")
        )
        assertTrue(saved)
        assertNotNull(backend.blob)
        assertFalse("plaintext refresh token must not appear in stored blob", backend.blob!!.contains("rt-secret-999"))
        assertFalse("plaintext uid must not appear in stored blob", backend.blob!!.contains("uid-123"))

        val read = SecureAuthStore.readSession(backend)
        assertEquals(SecureAuthStore.AuthSession("uid-123", "user@example.com", "rt-secret-999"), read)

        SecureAuthStore.clear(backend)
        assertNull(backend.blob)
        assertNull(SecureAuthStore.readSession(backend))
    }

    @Test
    fun storeWipesCorruptOrInvalidatedCiphertextSafely() {
        val backend = FakeBackend(newAesKey())
        assertTrue(SecureAuthStore.saveSession(backend, SecureAuthStore.AuthSession("u1", "a@b.c", "rt1")))
        // Simulate device restore / invalidated Keystore key
        backend.rotateKeyWithoutReencrypting(newAesKey())
        assertNull(SecureAuthStore.readSession(backend))
        assertNull("corrupted blob should be wiped", backend.blob)
    }

    @Test
    fun storeRejectsBlankUidOrRefresh() {
        val backend = FakeBackend(newAesKey())
        assertFalse(SecureAuthStore.saveSession(backend, SecureAuthStore.AuthSession("", "a@b.c", "rt")))
        assertFalse(SecureAuthStore.saveSession(backend, SecureAuthStore.AuthSession("u1", "a@b.c", "   ")))
        assertNull(backend.blob)
    }

    @Test
    fun storeRecoversWhenExistingKeyFailsToEncrypt() {
        val failingKey = object : SecretKey {
            override fun getAlgorithm() = "BROKEN"
            override fun getFormat() = "RAW"
            override fun getEncoded() = ByteArray(0)
        }
        val backend = FakeBackend(failingKey)
        val ok = SecureAuthStore.saveSession(backend, SecureAuthStore.AuthSession("u1", "a@b.c", "rt1"))
        assertTrue("saveSession must regenerate key and succeed", ok)
        assertEquals(1, backend.keyDeleted)
        assertEquals(SecureAuthStore.AuthSession("u1", "a@b.c", "rt1"), SecureAuthStore.readSession(backend))
    }

    @Test
    fun casGuardsPreventResurrectingSignedOutOrClobberingNewAccount() {
        val backend = FakeBackend(newAesKey())
        val oldSession = SecureAuthStore.AuthSession("u1", "old@b.c", "rt-old")
        val newSession = SecureAuthStore.AuthSession("u2", "new@b.c", "rt-new")

        // 1. User signs out while refresh is in flight -> rotation must NOT resurrect old session
        assertTrue(SecureAuthStore.saveSession(backend, oldSession))
        SecureAuthStore.clear(backend)
        assertFalse(SecureAuthStore.rotateRefreshIfMatches(backend, oldSession, "rt-rotated"))
        assertNull(SecureAuthStore.readSession(backend))

        // 2. User switches to new account while old refresh is in flight -> invalid old refresh must NOT wipe new account
        assertTrue(SecureAuthStore.saveSession(backend, newSession))
        assertFalse(SecureAuthStore.clearIfMatches(backend, oldSession))
        assertFalse(SecureAuthStore.rotateRefreshIfMatches(backend, oldSession, "rt-rotated"))
        assertEquals(newSession, SecureAuthStore.readSession(backend))

        // 3. Matching session rotates and clears properly
        assertTrue(SecureAuthStore.rotateRefreshIfMatches(backend, newSession, "rt-new-2"))
        val rotated = newSession.copy(refresh = "rt-new-2")
        assertEquals(rotated, SecureAuthStore.readSession(backend))
        assertTrue(SecureAuthStore.clearIfMatches(backend, rotated))
        assertNull(SecureAuthStore.readSession(backend))
    }

    private class FlakyKeyBackend(private val key: SecretKey) : SecureAuthStore.Backend {
        var blob: String? = null
        var failures = 0
        override fun getOrCreateKey(): SecretKey {
            if (failures > 0) { failures--; throw java.security.KeyStoreException("keystore busy") }
            return key
        }
        override fun deleteKey() {}
        override fun readBlob(): String? = blob
        override fun writeBlob(value: String?): Boolean { blob = value; return true }
    }

    @Test
    fun aKeystoreHiccupDoesNotSignTheUserOut() {
        val backend = FlakyKeyBackend(newAesKey())
        val session = SecureAuthStore.AuthSession("u1", "a@b.c", "rt1")
        assertTrue(SecureAuthStore.saveSession(backend, session))
        val stored = backend.blob
        backend.failures = 1
        assertNull(SecureAuthStore.readSession(backend))
        assertEquals("the saved session must survive a failed key load", stored, backend.blob)
        assertEquals(session, SecureAuthStore.readSession(backend))
    }
}

