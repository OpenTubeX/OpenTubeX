package org.opentubex.app.watch

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import kotlinx.serialization.json.put
import org.opentubex.app.core.t
import org.opentubex.app.design.FtIcon
import org.opentubex.app.design.FtIconButton
import org.opentubex.app.design.Otx
import org.opentubex.app.design.ftScrollbar
import org.opentubex.app.design.iconSizeFor
import org.opentubex.app.design.rememberListFocus
import org.opentubex.app.design.tabular
import org.opentubex.app.design.userText
import org.opentubex.app.items.ScrollsClearOfBars
import org.opentubex.app.items.cards.ItemImage
import org.opentubex.app.items.sheets.copyLink
import org.opentubex.app.player.WatchSessions
import org.opentubex.app.player.controls.Storyboard
import org.opentubex.app.player.controls.StoryboardSheets
import org.opentubex.app.player.controls.rememberStoryboard
import org.opentubex.app.player.controls.rememberStoryboardSheets
import org.opentubex.app.player.menu.TimestampNotes
import org.opentubex.app.shell.keys.rowArrows

/** The chapters of the video, of which the one that plays stays in view. */
@Composable
internal fun ChaptersPanel(ui: WatchUi, place: PanelPlace, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val video = ui.video
    val chapters = video?.chapters ?: Chapters()
    val isLocalFile = WatchSessions.handle(ui.tabId)?.model?.page?.isLocalFile == true
    Column(modifier) {
        PanelHeader(chapters.title.ifEmpty { t("Chapters.Chapters") }, if (place == PanelPlace.Dock) "player:chapters" else "list-ol", place, onClose, closeLabel = t("Chapters.Close Chapters"))
        chapters.note?.let {
            Row(Modifier.padding(start = 16.dp, top = 8.dp, end = 16.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                FtIcon("circle-info", null, Modifier.size(16.dp), Otx.colors.textTertiary)
                Text(it, color = Otx.colors.textTertiary, style = Otx.type.supporting.copy(fontSize = 13.sp))
            }
        }
        val current = ui.state?.chapterIndex ?: -1
        val looped = ui.state?.loopedChapter
        val list = rememberLazyListState()
        val follow = rememberPlaybackFollow(list, current)
        val rows = rememberListFocus(list)
        val hasPictures = video?.thumbnail != null || chapters.items.any { it.thumbnail != null }
        // YouTube only sends pictures for some chapters. The others show their first moment.
        val storyboard = rememberStoryboard(
            WatchSessions.handle(ui.tabId)?.model?.media?.storyboard.takeIf { chapters.items.any { it.thumbnail == null } }, chapters.items.lastOrNull()?.endSeconds ?: 0.0,
        )
        val sheets = rememberStoryboardSheets(storyboard)
        val isDock = place == PanelPlace.Dock
        val pictureWidth = if (Otx.window.width > 680.dp) 100.dp else 82.dp
        Box(panelBody(place)) {
            // Arrow keys also lead below the button.
            ScrollsClearOfBars(follow.syncSpace) {
                LazyColumn(Modifier.fillMaxWidth().ftScrollbar(list) { if (it) follow.leave() }.rowArrows(rows, chapters.items.size, follow::leave), list, contentPadding = (if (isDock) 0.dp else 8.dp).let { PaddingValues(it, it, it, maxOf(it, follow.syncSpace)) }, verticalArrangement = Arrangement.spacedBy(if (isDock) 0.dp else 2.dp)) {
                    itemsIndexed(chapters.items, key = { index, _ -> index }) { index, chapter ->
                        val isCurrent = index == current
                        val isFirst = index == 0
                        val isLast = index == chapters.items.lastIndex
                        Row(rows.entry(index).then(if (isDock) Modifier.dockRow(isCurrent) else Modifier.segment(isFirst, isLast, isCurrent)).heightIn(min = 74.dp), verticalAlignment = Alignment.CenterVertically) {
                            Row(
                                Modifier.weight(1f).rowButton({ follow.isFollowing = true; ui.seek(chapter.startSeconds) }, if (isDock) RectangleShape else segmentShape(isFirst, isLast, reachesEnd = false)).heightIn(min = 74.dp).padding(start = if (pictureWidth > 90.dp) 14.dp else 10.dp, top = 8.dp, bottom = 8.dp),
                                Arrangement.spacedBy(if (pictureWidth > 90.dp) 14.dp else 10.dp),
                                Alignment.CenterVertically,
                            ) {
                                if (hasPictures) ChapterPicture(chapter, video?.thumbnail, storyboard, sheets, Modifier.width(pictureWidth).aspectRatio(16f / 9).clip(Otx.shapes.small))
                                Column(Modifier.weight(1f).padding(end = 8.dp), Arrangement.spacedBy(8.dp)) {
                                    Text(chapter.title, style = Otx.type.label.copy(lineHeight = 18.2.sp, fontWeight = if (isCurrent) FontWeight.Bold else FontWeight.Medium).userText())
                                    Timestamp(chapter.timestamp, isCurrent, isOnVideo = isDock)
                                }
                            }
                            if (chapters.items.size > 1) {
                                val isLooped = looped == index
                                FtIconButton(
                                    "retweet", t("Chapters.Loop Chapter", "chapter" to chapter.title), { ui.run("watch.loopChapter") { put("index", index) } },
                                    iconSize = iconSizeFor(20.sp), tint = if (isLooped) (if (isDock) VIDEO_BLUE else Otx.colors.accent) else Color.Unspecified, selected = if (isLooped) true else null,
                                )
                            }
                            // Files of this device have no address to share.
                            if (!isLocalFile) FtIconButton("share-nodes", t("Chapters.Copy Timestamp Link", "timestamp" to chapter.timestamp), {
                                WatchSessions.handle(ui.tabId)?.model?.let { TimestampNotes.copyLink(it, chapter.startSeconds) }
                            }, Modifier.padding(end = 4.dp), iconSize = iconSizeFor(20.sp))
                        }
                    }
                }
            }
            SyncButton(follow)
        }
    }
}

@Composable
private fun ChapterPicture(chapter: VideoChapter, fallback: String?, storyboard: Storyboard?, sheets: StoryboardSheets, modifier: Modifier) {
    val frame = if (chapter.thumbnail == null) storyboard?.nearest(chapter.startSeconds) else null
    val sheet = frame?.let { sheets.get(it.sheet) } ?: return ItemImage(chapter.thumbnail ?: fallback, modifier)
    Canvas(modifier) { drawImage(sheet, frame.offset, frame.size, IntOffset.Zero, IntSize(size.width.roundToInt(), size.height.roundToInt())) }
}

/** Beside the video, chapters keep the look of its controls in every theme. */
private val VIDEO_BLUE = Color(0xFF55B6FF)
private val VIDEO_BLUE_FILL = Color(36, 76, 119, 224)

private fun Modifier.dockRow(isCurrent: Boolean) = fillMaxWidth().background(if (isCurrent) Color.White.copy(alpha = 0.14f) else Color(20, 20, 20, 97)).drawBehind {
    val line = 1.dp.toPx()
    drawRect(Color.White.copy(alpha = 0.06f), Offset(0f, size.height - line), Size(size.width, line))
}.semantics { selected = isCurrent }

/** A time in a pill, as in lists of moments of a video. */
@Composable
private fun Timestamp(text: String, isCurrent: Boolean, isOnVideo: Boolean) = Text(
    text,
    Modifier.clip(Otx.shapes.extraSmall).background(if (isOnVideo) VIDEO_BLUE_FILL else Otx.colors.primary.copy(alpha = if (isCurrent) 0.45f else 0.16f)).padding(horizontal = 6.dp, vertical = 1.5.dp),
    if (isOnVideo) VIDEO_BLUE else Otx.colors.text, style = Otx.type.supporting.copy(fontSize = 13.sp, lineHeight = 18.sp).tabular(),
)
