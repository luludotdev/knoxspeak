package dev.lulu.knoxspeak;

import me.zed_0xff.zombie_buddy.Patch;

import java.lang.reflect.Field;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;

// ZombieBuddy rewrites this class while it transforms the target: never reference game types here (a
// PlayerTimeoutPacket reference made the game define that class twice and crash). Self-test: PlayerLeftSelfTest.
@Patch(className = "zombie.network.packets.service.PlayerTimeoutPacket", methodName = "processClient")
public final class PlayerLeftPatch {
    private static final Queue<Short> left = new ConcurrentLinkedQueue<>();
    private static volatile Field onlineIdField;
    private static volatile boolean failed;

    private static volatile Object probe;
    private static volatile boolean applied;

    private PlayerLeftPatch() {
    }

    @Patch.OnEnter(skipOn = true)
    public static boolean enter(@Patch.This Object packet) {
        return onPacket(packet);
    }

    public static boolean onPacket(Object packet) {
        if (packet == probe) {
            applied = true;
            return true;
        }

        if (failed) return false;
        try {
            Field f = onlineIdField;
            if (f == null) {
                f = packet.getClass().getDeclaredField("onlineId");
                f.setAccessible(true);
                onlineIdField = f;
            }
            short id = f.getShort(packet);
            if (id >= 0) left.add(id);
        } catch (ReflectiveOperationException | RuntimeException e) {
            failed = true;
            Log.warn("player-left hook disabled: " + e);
        }

        return false;
    }

    static Short poll() {
        return left.poll();
    }

    static void setProbe(Object packet) {
        probe = packet;
    }

    static boolean applied() {
        return applied;
    }
}
