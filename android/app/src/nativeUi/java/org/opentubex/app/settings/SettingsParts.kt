package org.opentubex.app.settings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.opentubex.app.design.*
import org.opentubex.app.items.LinkTarget
import org.opentubex.app.items.cards.clickableLink
import org.opentubex.app.shell.Overlays
import org.opentubex.app.shell.overlays.promptInset
import org.opentubex.app.shell.PromptButton
import org.opentubex.app.core.t

/** Opens a web address, or its menu when it is held. */
@Composable
internal fun Modifier.settingsLink(url: String, text: String): Modifier {
    val host = LocalSettingsScope.current.host
    return clickableLink(LinkTarget(url, text)) { host.openLink(url) }
}

/** A choice in a dialog. */
@Composable
internal fun SheetRow(label: String, icon: String? = null, modifier: Modifier = Modifier, detail: String? = null, enabled: Boolean = true, onClick: () -> Unit) = Row(
    modifier.fillMaxWidth().clip(Otx.shapes.medium).clickable(enabled = enabled, role = Role.Button, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 6.dp),
    Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
) {
    if (icon != null) FtIcon(icon, null, Modifier.size(24.dp), Otx.colors.textSecondary)
    Column(Modifier.weight(1f)) {
        Text(label, maxLines = 2, overflow = TextOverflow.Ellipsis, style = Otx.type.field)
        if (detail != null) Text(detail, color = Otx.colors.textSecondary, style = Otx.type.caption)
    }
}

/** A dialog with a few fields and buttons, see [FtPromptDialog]. */
@Composable
internal fun FormDialog(title: String, onClosed: () -> Unit, maxWidth: Dp = 480.dp, fillsPhones: Boolean = true, spreadsButtons: Boolean = false, bottom: Dp = 0.dp, icon: String? = null, buttons: @Composable (close: () -> Unit) -> Unit, content: @Composable ColumnScope.() -> Unit) =
    FtPromptDialog(title, onClosed, maxWidth, fillsPhones, spreadsButtons, icon, buttons) {
        // What scrolls reaches below the title, which would otherwise cut off the label of a field at its top.
        Column(Modifier.weight(1f, fill = false).outlineBounds().scrollsWithBar().padding(start = promptInset, top = labelRise(), end = promptInset, bottom = bottom), Arrangement.spacedBy(16.dp), content = content)
    }

/** Asks before something that can't be undone. */
internal fun Overlays.confirm(title: String, message: String?, action: String, icon: String, destructive: Boolean = true, onConfirm: () -> Unit) = prompt(
    title = title, message = message,
    buttons = listOf(PromptButton(action, icon, primary = !destructive, destructive = destructive, onSelect = onConfirm), PromptButton(t("Cancel"), "xmark")),
)

/** Puts the cursor into the field that gets this, once the field shows and [ready]. */
@Composable
internal fun rememberFieldFocus(ready: Boolean = true): FocusRequester {
    val focus = remember { FocusRequester() }
    LaunchedEffect(ready) { if (ready) runCatching { focus.requestFocus() } }
    return focus
}

/** Follows a value that changes with every key only once it rests, such as what is searched for. */
@Composable
internal fun <Value> rememberSettled(value: Value, waitMs: Long = 200): State<Value> {
    val settled = remember { mutableStateOf(value) }
    LaunchedEffect(value) {
        if (settled.value != value) delay(waitMs)
        settled.value = value
    }
    return settled
}

/**
 * A field in the middle of its row, whatever follows it: the buttons, help and marks
 * of [after] are in the room that it leaves on both sides.
 *
 * @param inset that room, where it does not have to be wider
 */
@Composable
internal fun CenteredField(modifier: Modifier = Modifier, width: Dp = 340.dp, inset: Dp = 0.dp, after: @Composable () -> Unit = {}, field: @Composable () -> Unit) = Layout(
    {
        Box(propagateMinConstraints = true) { field() }
        BesideField { Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) { after() } }
    },
    modifier.fillMaxWidth().outlineBounds(),
) { measurables, constraints ->
    val gap = 8.dp.roundToPx()
    val end = measurables[1].measure(Constraints())
    // It can reach into the padding of the card.
    val side = maxOf(inset.roundToPx(), if (end.width == 0) 0 else gap + end.width - CARD_PADDING.roundToPx())
    val room = minOf(width.roundToPx(), constraints.maxWidth - side * 2)
    val body = measurables[0].measure(Constraints(minWidth = room, maxWidth = room))
    layout(constraints.maxWidth, body.height) {
        val start = (constraints.maxWidth - room) / 2
        body.placeRelative(start, 0)
        end.placeRelative(start + room + gap, 0)
    }
}

/** The room around the outline of a field that is a block of its own, or [follows] the one above it closely. */
@Composable
internal fun Modifier.fieldRoom(follows: Boolean = false): Modifier {
    val block = 8.dp * Otx.density
    return padding(top = if (follows) (10.dp - block).coerceAtLeast(0.dp) else 10.dp + block, bottom = 10.dp + block)
}

/**
 * A field that hands its text over when the user is done with it, and not with every key.
 *
 * @param onCancel for a field that replaces the text it edits: it starts with all of that selected, and Escape leaves it as it was
 */
@Composable
internal fun CommitField(
    value: String,
    label: String,
    modifier: Modifier = Modifier,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    placeholder: String? = null,
    icon: String? = null,
    supportingText: String? = null,
    isError: Boolean = false,
    enabled: Boolean = true,
    maxLength: Int = Int.MAX_VALUE,
    action: FieldAction? = null,
    onCancel: (() -> Unit)? = null,
    onCommit: (String) -> Unit,
) {
    var text by remember(value) { mutableStateOf(value) }
    // Leaving a field that shows only for one edit must not repeat or undo what ended it.
    var isDone by remember { mutableStateOf(false) }
    val interactions = remember { MutableInteractionSource() }
    val focused by interactions.collectIsFocusedAsState()
    var wasFocused by remember { mutableStateOf(false) }
    val current by rememberUpdatedState(text)
    val commit by rememberUpdatedState(onCommit)
    val saved by rememberUpdatedState(value)
    fun finish(text: String) {
        if (isDone) return
        isDone = onCancel != null
        commit(text)
    }
    LaunchedEffect(focused) {
        if (wasFocused && !focused) finish(current)
        wasFocused = focused
    }
    // Leaving the page counts as well.
    DisposableEffect(Unit) { onDispose { if (!isDone && wasFocused && current != saved) commit(current) } }
    FtTextField(
        text, { text = it }, label,
        modifier.onPreviewKeyEvent { event ->
            if (onCancel == null || event.key != Key.Escape) return@onPreviewKeyEvent false
            if (event.type == KeyEventType.KeyUp) {
                isDone = true
                onCancel()
            }
            true
        },
        placeholder = placeholder, icon = icon, supportingText = supportingText, isError = isError, enabled = enabled, action = action, maxLength = maxLength,
        onSubmit = { finish(text) }, onStepped = { finish(text) }, keyboardOptions = keyboardOptions, interactions = interactions,
        focusRequester = if (onCancel == null) null else rememberFieldFocus(), selectsOnFocus = onCancel != null,
    )
}

/** Copies text. A [secret] does not show in the system's preview of the clipboard. */
internal fun Context.copyText(label: String, text: String, secret: Boolean = false) {
    val clip = ClipData.newPlainText(label, text)
    if (secret) clip.description.extras = PersistableBundle().apply { putBoolean(EXTRA_IS_SENSITIVE, true) }
    getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
}

/** The value of `ClipDescription.EXTRA_IS_SENSITIVE`, which older systems ignore. */
private const val EXTRA_IS_SENSITIVE = "android.content.extra.IS_SENSITIVE"

/** The space around a list that fills a page, whose end stays clear of the system's bar. */
@Composable
internal fun pagePadding(horizontal: Dp = 14.dp, top: Dp = 12.dp): PaddingValues =
    PaddingValues(horizontal, top, horizontal, 24.dp + LocalPageInsets.current.calculateBottomPadding())
