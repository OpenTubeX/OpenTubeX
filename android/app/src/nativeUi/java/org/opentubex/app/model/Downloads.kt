package org.opentubex.app.model

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable

/** The slice `downloads.page`. */
@Immutable
@Serializable
data class DownloadsPage(
    val enabled: Boolean = true,
    val refreshing: Boolean = false,
    val isEmpty: Boolean = false,
    val totalSize: String? = null,
    /** The label of the button for `downloads.playAll`, null while no finished download can play. */
    val playAll: String? = null,
    /** Null while the rows offer their own actions. */
    val selection: DownloadSelection? = null,
    /** For `downloads.bulk`. */
    val actions: List<LinkAction> = emptyList(),
    /** `active`, `queue`, `finished` and `canceled`, as far as they have entries. */
    val sections: List<DownloadSection> = emptyList(),
    val filters: DownloadFilters? = null,
)

/** The finished downloads that are selected, as far as the filters show them. */
@Immutable
@Serializable
data class DownloadSelection(
    val text: String = "",
    /** `on`, `mixed` or `off`. */
    val all: String = "off",
    val actions: List<SelectionAction> = emptyList(),
)

/** `playlist`, `remove`, `queue` or `clear`, for `downloads.runSelected`. */
@Immutable
@Serializable
data class SelectionAction(val id: String, val label: String, val icon: String, val enabled: Boolean = true)

@Immutable
@Serializable
data class DownloadSection(val id: String, val title: String, val list: ListInfo)

@Immutable
@Serializable
data class DownloadFilters(
    val query: String = "",
    val format: String = "",
    val period: String = "",
    val sort: String = "date-desc",
    val formats: List<Choice> = emptyList(),
    val periods: List<Choice> = emptyList(),
    val sorts: List<Choice> = emptyList(),
    val isFiltered: Boolean = false,
    val noMatches: String? = null,
)

/** What a download shows, in its row and in the prompt that started it. */
@Immutable
@Serializable
data class DownloadRow(
    val status: String = "",
    val text: String? = null,
    /** When the current step started in milliseconds, from which the interface counts up. */
    val since: Long? = null,
    /** The last line of yt-dlp, while the progress says nothing. */
    val output: String? = null,
    val transfer: String? = null,
    val showsProgress: Boolean = false,
    /** Null while the progress is not known. */
    val percent: Float? = null,
    /** The videos of a playlist that load at the same time. */
    val videos: List<ActiveVideo> = emptyList(),
    val warnings: List<String> = emptyList(),
    val error: String? = null,
    val hint: DownloadHint? = null,
    val channel: String? = null,
    val currentVideo: String? = null,
    val summary: String? = null,
    val action: LinkAction? = null,
    val retrying: Boolean = false,
    val selected: Boolean = false,
)

@Immutable
@Serializable
data class ActiveVideo(val title: String, val status: String = "", val percent: Float? = null)

/** What can help after a failure. [linkText] is the part of [text] that opens [url]. */
@Immutable
@Serializable
data class DownloadHint(val proxy: String? = null, val text: String, val linkText: String, val url: String)

/** The slice `downloads.details`. */
@Immutable
@Serializable
data class DownloadDetails(
    val title: String? = null,
    val thumbnail: String? = null,
    val channel: String? = null,
    val currentVideo: String? = null,
    val summary: String = "",
    val notice: String? = null,
    val files: List<String> = emptyList(),
    val moreFiles: String? = null,
    val hasLog: Boolean = false,
    /** Whether its log can still grow. */
    val running: Boolean = false,
)

/** The slice `downloads.prompt`. */
@Immutable
@Serializable
data class DownloadPrompt(
    val title: String = "",
    val name: String = "",
    val thumbnail: String? = null,
    /** `unsaved` once an option differs from every template. */
    val template: String = "",
    val templates: List<Choice> = emptyList(),
    val canDeleteTemplate: Boolean = false,
    val templateName: String = "",
    val options: DownloadOptions = DownloadOptions(),
    val loadingSizes: Boolean = false,
    /** Why the formats could not be loaded, empty when yt-dlp gave no reason. Null unless that failed. */
    val lookupError: String? = null,
    /** Null where the tracks can't be known. */
    val audio: AudioTracks? = null,
    val subtitles: SubtitleTracks = SubtitleTracks(),
    val canSaveChat: Boolean = false,
    val selection: PartSelection? = null,
    /** Null unless the download is split by chapters. Its list is null until they are known. */
    val chapters: PartSelection? = null,
    val folder: DownloadFolder = DownloadFolder(),
    val canStart: Boolean = false,
    /** Shown instead of the options once the download started. */
    val progress: DownloadProgress? = null,
)

/** The choices of a download or template. Options are set by their name in [values]. */
@Immutable
@Serializable
data class DownloadOptions(
    val values: DownloadValues = DownloadValues(),
    val subtitlesOnly: Boolean = false,
    val modes: List<Choice> = emptyList(),
    val qualities: List<Choice> = emptyList(),
    val containers: List<Choice> = emptyList(),
    val format: FormatOption = FormatOption(),
    val sponsorBlockCategories: List<Choice> = emptyList(),
    val errors: OptionErrors = OptionErrors(),
    val filenameHelp: String = "",
)

/** What is wrong with options, by their field. */
@Immutable
@Serializable
data class OptionErrors(val filename: String? = null, val startTime: String? = null, val endTime: String? = null) {
    val isEmpty get() = this == OptionErrors()
}

/** The select for codecs, or subtitle formats, whose option is named `format`. */
@Immutable
@Serializable
data class FormatOption(val key: String = "", val label: String = "", val choices: List<Choice> = emptyList())

@Immutable
@Serializable
data class DownloadValues(
    /** `video`, `audio` or `subtitles` */
    val mode: String = "video",
    val quality: String = "",
    val videoFormat: String = "",
    val videoCodec: String = "",
    val audioFormat: String = "",
    val subtitleFormat: String = "",
    val filenameTemplate: String = "",
    val startTime: String = "",
    val endTime: String = "",
    val preciseCuts: Boolean = false,
    val splitChapters: Boolean = false,
    val removeSponsorblock: Boolean = false,
    val sponsorBlockCategories: List<String> = emptyList(),
    val includeSubtitles: Boolean = false,
    val embedSubtitles: Boolean = false,
    val subtitleLanguages: String = "",
    val embedThumbnail: Boolean = false,
    val embedMetadata: Boolean = false,
    val saveChat: Boolean = false,
    val customArgs: String = "",
)

@Immutable
@Serializable
data class AudioTracks(
    val tracks: List<Choice> = emptyList(),
    val selected: List<String> = emptyList(),
    val multiple: Boolean = false,
    val enabled: Boolean = false,
    val loading: Boolean = false,
)

@Immutable
@Serializable
data class SubtitleTracks(
    val enabled: Boolean = false,
    val loading: Boolean = false,
    /** Null when a text selects the languages, as for playlists. */
    val tracks: List<SubtitleTrack>? = null,
    val selected: List<String> = emptyList(),
    val emptyLabel: String = "",
)

@Immutable
@Serializable
data class SubtitleTrack(val value: String, val label: String, val translation: Boolean = false)

/** The parts that download: the videos of a playlist, or the chapters of a video. */
@Immutable
@Serializable
data class PartSelection(
    val list: ListInfo? = null,
    val count: Int = 0,
    val total: Int = 0,
    val allSelected: Boolean = true,
    val notice: String? = null,
    val error: String? = null,
)

@Immutable
@Serializable
data class DownloadFolder(
    val name: String = "",
    val required: Boolean = false,
    val label: String = "",
    /** Whether the options name another folder than the one for all downloads. */
    val canReset: Boolean = false,
)

/** A started download, with the fields of [DownloadRow]. */
@Immutable
@Serializable
data class DownloadProgress(
    val id: Long,
    val status: String = "",
    val text: String = "",
    val since: Long? = null,
    val output: String? = null,
    val transfer: String? = null,
    val showsProgress: Boolean = false,
    val percent: Float? = null,
    val videos: List<ActiveVideo> = emptyList(),
    val warnings: List<String> = emptyList(),
    val error: String? = null,
    val hint: DownloadHint? = null,
    val notice: String? = null,
    val canStop: Boolean = false,
    val canCancel: Boolean = false,
)

/** The slice `downloads.localVod`. */
@Immutable
@Serializable
data class LocalVod(
    val media: PickedFileState = PickedFileState(),
    val chat: PickedFileState = PickedFileState(),
    val summary: String? = null,
    val busy: Boolean = false,
    val canAdd: Boolean = false,
)

/** The slice `downloads.import`. */
@Immutable
@Serializable
data class DownloadImport(
    val backup: PickedFileState = PickedFileState(),
    val folder: PickedFileState = PickedFileState(),
    val canChooseFolder: Boolean = false,
    val summary: List<String> = emptyList(),
    val busy: Boolean = false,
    val canImport: Boolean = false,
)

@Immutable
@Serializable
data class PickedFileState(val label: String = "", val name: String? = null, val error: String? = null)
