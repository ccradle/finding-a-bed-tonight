package common;

import java.nio.ByteBuffer;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Six-digit RFC 6238 code (HMAC-SHA1, 30 s step) for the platform operator test account.
 * The Playwright counterpart is e2e/playwright/helpers/auth/totp-helper.ts.
 */
public final class Totp {

    private static final String BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    private static final long STEP_MILLIS = 30_000L;

    private Totp() {
    }

    public static String now(String base32Secret) {
        return at(base32Secret, System.currentTimeMillis() / STEP_MILLIS);
    }

    /** The server refuses a code it has already accepted, so a second sign-in must wait for the next one. */
    public static String next(String base32Secret) throws InterruptedException {
        Thread.sleep(STEP_MILLIS - System.currentTimeMillis() % STEP_MILLIS + 500);
        return now(base32Secret);
    }

    static String at(String base32Secret, long step) {
        try {
            Mac mac = Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(decode(base32Secret), "HmacSHA1"));
            byte[] hash = mac.doFinal(ByteBuffer.allocate(Long.BYTES).putLong(step).array());
            int offset = hash[hash.length - 1] & 0x0f;
            int binary = ByteBuffer.wrap(hash, offset, Integer.BYTES).getInt() & 0x7fffffff;
            return String.format(Locale.ROOT, "%06d", binary % 1_000_000);
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] decode(String base32) {
        ByteBuffer out = ByteBuffer.allocate(base32.length() * 5 / 8);
        int bits = 0;
        int value = 0;
        for (char c : base32.toCharArray()) {
            value = (value << 5) | BASE32.indexOf(c);
            bits += 5;
            if (bits >= 8) {
                bits -= 8;
                out.put((byte) (value >>> bits));
            }
        }
        return out.array();
    }
}
