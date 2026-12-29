package com.technion.semestero.wear;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPublicKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import javax.net.SocketFactory;

/**
 * Talks to Semestero on a computer in the same Wi-Fi. The computer's side, and why the number is safe, is in wifi_server.js.
 * The watch only reads: it sends no data of its own. No Android classes here, so tests/watch_wifi.test.js runs it as it is.
 */
final class PcLink {
    static final int PORT = 47631; // also in wifi_server.js
    private static final int MAX_LINE = 2 * 1024 * 1024;
    private static final int FIND_TIMEOUT_MS = 700;
    private static final int ASK_AGAIN_MS = 1500;
    private static final SecureRandom RANDOM = new SecureRandom();

    /** What went wrong, as a short name: the computer's own error names, "unreachable", "first", "several" or "old". */
    static final class Problem extends Exception {
        Problem(String name) {
            super(name);
        }
    }

    /** A computer that runs Semestero, and its greeting. */
    static final class Computer {
        final String host;
        final String hello;

        Computer(String host, String hello) {
            this.host = host;
            this.hello = hello;
        }

        String id() {
            return field(hello, "id");
        }
    }

    /** What the watch keeps after the computer approved it. */
    static final class Approval {
        final String pcId;
        final String deviceId;
        final String key;

        Approval(String pcId, String deviceId, String key) {
            this.pcId = pcId;
            this.deviceId = deviceId;
            this.key = key;
        }
    }

    private final SocketFactory sockets;
    private final int port;

    PcLink(SocketFactory sockets, int port) {
        this.sockets = sockets;
        this.port = port;
    }

    /** Only a home-network address written as numbers, so this can't be used to reach anything on the internet. */
    static boolean isHomeAddress(String host) {
        return host != null && host.matches("(127\\.0|10\\.\\d{1,3}|192\\.168|172\\.(1[6-9]|2\\d|3[01]))\\.\\d{1,3}\\.\\d{1,3}");
    }

    // ---- Finding the computer ----

    Computer greet(String host, int timeoutMs) throws Problem {
        return new Computer(host, talk(host, "", timeoutMs));
    }

    /** Every computer on the network of this address. Takes about 3 seconds. */
    List<Computer> find(String ownAddress) {
        String prefix = ownAddress.substring(0, ownAddress.lastIndexOf('.') + 1);
        ExecutorService pool = Executors.newFixedThreadPool(64);
        List<Computer> found = new ArrayList<>();
        try {
            List<Future<Computer>> searches = new ArrayList<>();
            for (int i = 1; i < 255; i++) {
                String host = prefix + i;
                searches.add(pool.submit(() -> greet(host, FIND_TIMEOUT_MS)));
            }
            for (Future<Computer> search : searches) {
                try {
                    found.add(search.get(15, TimeUnit.SECONDS));
                } catch (Exception nothingThere) {
                    // no Semestero at this address
                }
            }
        } finally {
            pool.shutdownNow();
        }
        return found;
    }

    // ---- Joining: both screens show the same number, and the person approves on the computer ----

    /** The computer to ask: one where "connect a device" was pressed, otherwise the only one that already has devices. */
    static Computer pick(List<Computer> found) throws Problem {
        if (found.isEmpty()) throw new Problem("unreachable");
        List<Computer> asking = new ArrayList<>(), open = new ArrayList<>();
        for (Computer c : found) if (c.hello.contains("\"pairing\":true")) asking.add(c);
        List<Computer> all = asking.isEmpty() ? found : asking;
        boolean old = false;
        for (Computer c : all) {
            if (!c.hello.contains("\"watch\":true")) old = true;
            else if (c.hello.contains("\"join\":true")) open.add(c);
        }
        if (open.isEmpty()) throw new Problem(old ? "old" : "first");
        if (open.size() > 1) throw new Problem("several");
        return open.get(0);
    }

    /** Returns null when stopped. */
    Approval join(Computer computer, String name, Consumer<String> showNumber, BooleanSupplier stopped) throws Problem {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"), RANDOM);
            KeyPair pair = generator.generateKeyPair();
            byte[] mine = pointOf((ECPublicKey) pair.getPublic());
            byte[] random = randomBytes(32);

            String start = askJoin(computer, "\"step\":\"start\",\"pub\":\"" + base64(mine) + "\"");
            String join = field(start, "join");
            byte[] theirs = bytes(field(start, "pub"));
            KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
            agreement.init(pair.getPrivate());
            agreement.doPhase(keyOf(theirs, (ECPublicKey) pair.getPublic()), true);
            byte[] key = sha256(utf8("semestero-wifi-1|join|"), agreement.generateSecret(), mine, theirs);

            String request = "{\"random\":\"" + base64(random) + "\",\"kind\":\"watch\",\"name\":\"" + name.replaceAll("[\"\\\\\\p{Cntrl}]", "") + "\"}";
            String answer = askJoin(computer, "\"step\":\"number\",\"join\":\"" + join + "\"," + lock(key, request, label(computer.id(), join, "join", "numberask")));
            byte[] theirRandom = bytes(field(answer, "random"));
            if (!MessageDigest.isEqual(sha256(theirs, mine, theirRandom), bytes(field(start, "commit")))) throw new Problem("refused");
            long number = ByteBuffer.wrap(sha256(utf8("number|"), mine, theirs, random, theirRandom)).getInt() & 0xFFFFFFFFL;
            showNumber.accept(String.format(Locale.US, "%06d", number % 1000000));

            for (int lost = 0; !stopped.getAsBoolean(); ) {
                Thread.sleep(ASK_AGAIN_MS);
                String reply;
                try {
                    reply = askJoin(computer, "\"step\":\"wait\",\"join\":\"" + join + "\"");
                    lost = 0;
                } catch (Problem p) {
                    if (!"unreachable".equals(p.getMessage()) || ++lost > 3) throw p;
                    continue;
                }
                if (reply.contains("\"wait\":true")) continue;
                String device = unlock(key, reply, label(computer.id(), join, "join", "waitanswer"));
                return new Approval(computer.id(), field(device, "deviceId"), field(device, "key"));
            }
            return null;
        } catch (Problem p) {
            throw p;
        } catch (Exception e) {
            throw new Problem("closed");
        }
    }

    // ---- Reading ----

    /** The classes and tasks from an approved computer, as JSON. */
    String read(Computer computer, Approval approval) throws Problem {
        String nonce = field(computer.hello, "nonce");
        byte[] key = bytes(approval.key);
        try {
            // The number from the greeting works once, for a minute
            String answer = checked(talk(computer.host, "{\"from\":\"" + approval.deviceId + "\",\"nonce\":\"" + nonce + "\","
                + lock(key, "{}", label(computer.id(), nonce, approval.deviceId, "ask")) + "}", 3000));
            return unlock(key, answer, label(computer.id(), nonce, approval.deviceId, "answer"));
        } catch (Problem p) {
            throw p;
        } catch (Exception e) {
            throw new Problem("unknown");
        }
    }

    // ---- One line of JSON each way ----

    private String askJoin(Computer computer, String fields) throws Problem {
        return checked(talk(computer.host, "{\"from\":\"join\"," + fields + "}", 3000));
    }

    private static String checked(String answer) throws Problem {
        String error = field(answer, "error");
        if (!error.isEmpty()) throw new Problem(error);
        return answer;
    }

    /** Reads the computer's greeting. With a line to send, sends it and returns the answer instead. */
    private String talk(String host, String line, int connectTimeoutMs) throws Problem {
        if (!isHomeAddress(host)) throw new Problem("unreachable");
        try (Socket socket = sockets.createSocket()) {
            socket.connect(new InetSocketAddress(InetAddress.getByName(host), port), connectTimeoutMs);
            socket.setSoTimeout(line.isEmpty() ? 2000 : 25000);
            String greeting = readLine(socket.getInputStream());
            if (!greeting.startsWith("{\"semestero\":1")) throw new Problem("unreachable");
            if (line.isEmpty()) return greeting;
            OutputStream out = socket.getOutputStream();
            out.write(utf8(line + "\n"));
            out.flush();
            return readLine(socket.getInputStream());
        } catch (IOException e) {
            throw new Problem("unreachable");
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream text = new ByteArrayOutputStream();
        byte[] part = new byte[16384];
        int count;
        while ((count = in.read(part)) > 0) {
            boolean end = part[count - 1] == '\n';
            text.write(part, 0, end ? count - 1 : count);
            if (end) return new String(text.toByteArray(), StandardCharsets.UTF_8);
            if (text.size() > MAX_LINE) throw new IOException("Too long");
        }
        throw new IOException("Connection closed");
    }

    /** A text field that holds no quotes: ids, numbers, error names and Base64. */
    static String field(String json, String name) {
        Matcher found = Pattern.compile("\"" + name + "\":\"([^\"\\\\]*)\"").matcher(json);
        return found.find() ? found.group(1) : "";
    }

    // ---- Encryption ----

    private static byte[] label(String pcId, String nonce, String from, String part) {
        return utf8(String.join("|", "semestero-wifi-1", pcId, nonce, from, part));
    }

    private static String lock(byte[] key, String value, byte[] label) throws Exception {
        byte[] iv = randomBytes(12);
        return "\"iv\":\"" + base64(iv) + "\",\"data\":\"" + base64(aes(Cipher.ENCRYPT_MODE, key, iv, label, utf8(value))) + "\"";
    }

    private static String unlock(byte[] key, String box, byte[] label) throws Exception {
        return new String(aes(Cipher.DECRYPT_MODE, key, bytes(field(box, "iv")), label, bytes(field(box, "data"))), StandardCharsets.UTF_8);
    }

    private static byte[] aes(int mode, byte[] key, byte[] iv, byte[] label, byte[] value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        cipher.updateAAD(label);
        return cipher.doFinal(value);
    }

    /** The public key as the other side sends it: 4, then x and y with 32 bytes each. */
    private static byte[] pointOf(ECPublicKey key) {
        byte[] point = new byte[65];
        point[0] = 4;
        copyNumber(key.getW().getAffineX(), point, 1);
        copyNumber(key.getW().getAffineY(), point, 33);
        return point;
    }

    private static void copyNumber(BigInteger number, byte[] to, int at) {
        byte[] value = number.toByteArray(); // can start with a zero for the sign, or be shorter than 32 bytes
        int length = Math.min(32, value.length);
        System.arraycopy(value, value.length - length, to, at + 32 - length, length);
    }

    private static ECPublicKey keyOf(byte[] point, ECPublicKey sameCurve) throws Exception {
        if (point.length != 65 || point[0] != 4) throw new Problem("format");
        ECPoint w = new ECPoint(new BigInteger(1, Arrays.copyOfRange(point, 1, 33)), new BigInteger(1, Arrays.copyOfRange(point, 33, 65)));
        return (ECPublicKey) KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(w, sameCurve.getParams()));
    }

    private static byte[] sha256(byte[]... parts) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        for (byte[] part : parts) digest.update(part);
        return digest.digest();
    }

    private static byte[] randomBytes(int count) {
        byte[] value = new byte[count];
        RANDOM.nextBytes(value);
        return value;
    }

    private static byte[] utf8(String value) {
        return value.getBytes(StandardCharsets.UTF_8);
    }

    private static String base64(byte[] value) {
        return Base64.getEncoder().encodeToString(value);
    }

    private static byte[] bytes(String base64) {
        return Base64.getDecoder().decode(base64);
    }
}
