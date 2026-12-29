package com.technion.semestero;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Lets another phone or tablet in the same Wi-Fi connect to this one. It only carries lines of text between that device and the page
 * (wifi_host.js), which checks who is asking and encrypts the answers. The page turns it on only while a device is paired, or while
 * the student waits for one, and only while the app is on the screen.
 */
final class WifiListener {
    /** Tells the page that it can take a line. An empty line asks for the greeting. The page answers with reply(). */
    interface Page {
        void take(String id);
    }

    private static final int MAX_CONNECTIONS = 12;
    private static final int GREETING_MS = 5000;
    private static final int LINE_MS = 30000;
    private static final int ANSWER_MS = 40000; // a waiting request is answered after 25 seconds at the latest

    private final Map<String, String> lines;
    private final Page page;
    private final Map<String, BlockingQueue<String>> answers = new ConcurrentHashMap<>();
    private final AtomicInteger open = new AtomicInteger();
    private final AtomicLong count = new AtomicLong();
    private ServerSocket server;
    private String address = "";

    WifiListener(Map<String, String> lines, Page page) {
        this.lines = lines;
        this.page = page;
    }

    /** Listens on this device's own address in the Wi-Fi, so not on mobile data. Calling it again with the same address changes nothing. */
    synchronized void start(String ownAddress, int port) throws IOException {
        if (server != null && !server.isClosed() && address.equals(ownAddress)) return;
        stop();
        ServerSocket next = new ServerSocket();
        try {
            next.setReuseAddress(true);
            next.bind(new InetSocketAddress(InetAddress.getByName(ownAddress), port), 20);
        } catch (IOException e) {
            next.close();
            throw e;
        }
        server = next;
        address = ownAddress;
        new Thread(() -> accept(next), "wifi-listen").start();
    }

    synchronized void stop() {
        ServerSocket old = server;
        server = null;
        address = "";
        if (old == null) return;
        try {
            old.close();
        } catch (IOException alreadyClosed) {
            // nothing to do
        }
    }

    void reply(String id, String line) {
        BlockingQueue<String> answer = id == null ? null : answers.get(id);
        if (answer != null && line != null) answer.offer(line);
    }

    private void accept(ServerSocket from) {
        while (!from.isClosed()) {
            try {
                Socket socket = from.accept();
                // Only this thread opens connections, so the count can't pass the limit in between
                if (!WifiSync.isHomeAddress(socket.getInetAddress().getHostAddress()) || open.get() >= MAX_CONNECTIONS) {
                    socket.close();
                    continue;
                }
                open.incrementAndGet();
                new Thread(() -> serve(socket), "wifi-serve").start();
            } catch (IOException e) {
                if (from.isClosed()) return;
            }
        }
    }

    private void serve(Socket socket) {
        String id = "in" + count.incrementAndGet();
        BlockingQueue<String> answer = new LinkedBlockingQueue<>(1);
        answers.put(id, answer);
        try (Socket connection = socket) {
            connection.setSoTimeout(LINE_MS);
            ask(id, "");
            if (!send(connection, answer.poll(GREETING_MS, TimeUnit.MILLISECONDS))) return;
            ask(id, WifiSync.readLine(connection.getInputStream()));
            send(connection, answer.poll(ANSWER_MS, TimeUnit.MILLISECONDS));
        } catch (IOException gone) {
            // the other device only wanted the greeting, or went away
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } finally {
            answers.remove(id);
            lines.remove(id); // in case the page never took it
            open.decrementAndGet();
        }
    }

    private void ask(String id, String line) {
        lines.put(id, line);
        page.take(id);
    }

    private static boolean send(Socket socket, String line) throws IOException {
        if (line == null) return false;
        OutputStream out = socket.getOutputStream();
        out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
        return true;
    }
}
