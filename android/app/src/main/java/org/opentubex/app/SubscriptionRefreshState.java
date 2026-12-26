package org.opentubex.app;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

final class SubscriptionRefreshState {
    record Snapshot(String token, String title, String cancelLabel, int progress) {}

    private Snapshot current;
    private int notifiedProgress;
    private final List<Consumer<Boolean>> activeListeners = new ArrayList<>();

    synchronized void observeActive(Consumer<Boolean> listener) {
        activeListeners.add(listener);
        listener.accept(current != null);
    }

    synchronized void removeActiveListener(Consumer<Boolean> listener) {
        activeListeners.remove(listener);
    }

    synchronized void begin(String token, String title, String cancelLabel) {
        show(new Snapshot(token, title, cancelLabel, 0));
        for (Consumer<Boolean> listener : new ArrayList<>(activeListeners)) listener.accept(true);
    }

    synchronized Snapshot nextFeed(String expectedToken, String title, String cancelLabel) {
        if (!isCurrent(expectedToken)) return null;
        show(new Snapshot(expectedToken, title, cancelLabel, 0));
        return current;
    }

    synchronized boolean update(String expectedToken, int progress) {
        if (!isCurrent(expectedToken)) return false;
        current = new Snapshot(current.token, current.title, current.cancelLabel, Math.max(0, Math.min(100, progress)));
        return true;
    }

    synchronized Snapshot snapshot(String expectedToken) {
        return isCurrent(expectedToken) ? current : null;
    }

    synchronized Snapshot takeNotificationSnapshot(String expectedToken) {
        if (!isCurrent(expectedToken) || notifiedProgress == current.progress) return null;
        notifiedProgress = current.progress;
        return current;
    }

    synchronized boolean finish(String expectedToken) {
        if (!isCurrent(expectedToken)) return false;
        show(null);
        for (Consumer<Boolean> listener : new ArrayList<>(activeListeners)) listener.accept(false);
        return true;
    }

    private void show(Snapshot next) {
        current = next;
        notifiedProgress = 0;
    }

    private boolean isCurrent(String expectedToken) {
        return current != null && current.token.equals(expectedToken);
    }
}
