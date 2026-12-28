package com.technion.semestero;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.net.SocketFactory;

/** Carries lines of text from wifi_sync.js to the Semestero app on another device in the same Wi-Fi, and back. The text is already encrypted. */
public final class WifiSync {
    static final int PORT = 47631; // also in wifi_server.js
    private static final int MAX_LINE = 12 * 1024 * 1024;
    private static final int FIND_TIMEOUT_MS = 700;

    private WifiSync() {}

    /** Only a home-network address written as numbers, so this can't be used to reach anything on the internet. */
    static boolean isHomeAddress(String host) {
        return host != null && host.matches("(10\\.\\d{1,3}|192\\.168|172\\.(1[6-9]|2\\d|3[01]))\\.\\d{1,3}\\.\\d{1,3}");
    }

    /** Reads the computer's greeting. With a line to send, sends it and returns the answer instead. */
    static String ask(SocketFactory factory, String host, int port, String line, int connectTimeoutMs) throws IOException {
        if (!isHomeAddress(host)) throw new IOException("Not a home address");
        try (Socket socket = factory.createSocket()) {
            socket.connect(new InetSocketAddress(InetAddress.getByName(host), port), connectTimeoutMs);
            socket.setSoTimeout(line.isEmpty() ? 2000 : 30000);
            String greeting = readLine(socket.getInputStream());
            if (!greeting.startsWith("{\"semestero\":1")) throw new IOException("Not Semestero");
            if (line.isEmpty()) return greeting;
            OutputStream out = socket.getOutputStream();
            out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
            out.flush();
            return readLine(socket.getInputStream());
        }
    }

    static String readLine(InputStream in) throws IOException {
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

    /** The Wi-Fi connection itself, also when the phone prefers mobile data. */
    private static Network wifi(ConnectivityManager manager) throws IOException {
        for (Network network : manager.getAllNetworks()) {
            NetworkCapabilities can = manager.getNetworkCapabilities(network);
            if (can != null && can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !can.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return network;
        }
        throw new IOException("No Wi-Fi");
    }

    static String ask(Context context, String host, String line) throws IOException {
        ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        return ask(wifi(manager).getSocketFactory(), host, PORT, line, 3000);
    }

    /** This device's own address in the Wi-Fi. */
    static String ownAddress(Context context) throws IOException {
        ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        LinkProperties link = manager.getLinkProperties(wifi(manager));
        String own = null;
        if (link != null) {
            for (LinkAddress address : link.getLinkAddresses()) {
                if (address.getAddress() instanceof Inet4Address && isHomeAddress(address.getAddress().getHostAddress())) own = address.getAddress().getHostAddress();
            }
        }
        if (own == null) throw new IOException("No home network");
        return own;
    }

    /** Every device in this Wi-Fi that runs Semestero and answers, as [{"host":"192.168.1.5","hello":{...}}]. Takes about 3 seconds. */
    static String find(Context context) throws IOException {
        ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        String own = ownAddress(context);
        return find(wifi(manager).getSocketFactory(), own.substring(0, own.lastIndexOf('.') + 1), PORT);
    }

    static String find(SocketFactory factory, String prefix, int port) {
        ExecutorService pool = Executors.newFixedThreadPool(64);
        try {
            List<Future<String>> searches = new ArrayList<>();
            for (int i = 1; i < 255; i++) {
                final String host = prefix + i;
                searches.add(pool.submit(() -> "{\"host\":\"" + host + "\",\"hello\":" + ask(factory, host, port, "", FIND_TIMEOUT_MS) + "}"));
            }
            StringBuilder found = new StringBuilder("[");
            for (Future<String> search : searches) {
                try {
                    String one = search.get(15, TimeUnit.SECONDS);
                    if (found.length() > 1) found.append(',');
                    found.append(one);
                } catch (Exception nothingThere) {
                    // no Semestero at this address
                }
            }
            return found.append(']').toString();
        } finally {
            pool.shutdownNow();
        }
    }
}
