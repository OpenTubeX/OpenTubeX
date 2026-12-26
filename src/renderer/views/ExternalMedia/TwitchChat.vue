<template>
  <FtCard
    ref="chatCard"
    class="card relative twitchChat"
    :class="{ fullscreenChat: fullscreenOverlay }"
    :style="{
      '--panel-resize-size': chatSize ? `${chatSize}px` : null,
      '--sidebar-panel-max-block-size': chatSize ? `${chatSize}px` : null
    }"
  >
    <header
      v-if="fullscreenOverlay"
      class="liveChatDockHeader"
    >
      <h3>
        <FtIcon
          class="liveChatDockTitleIcon"
          :icon="['fas', 'message']"
          aria-hidden="true"
        />
        {{ title }}
      </h3>
      <div
        ref="liveChatActionsRef"
        class="liveChatDockActions"
        @keydown.esc="closeSettingsMenu"
      >
        <button
          type="button"
          class="liveChatDockAction"
          :class="{ active: settingsMenuOpen }"
          :aria-label="t('Video.Live Chat Settings')"
          :title="t('Video.Live Chat Settings')"
          :aria-expanded="String(settingsMenuOpen)"
          @click="settingsMenuOpen = !settingsMenuOpen"
        >
          <FtIcon :icon="['fas', 'sliders']" />
        </button>
        <button
          type="button"
          class="liveChatDockAction"
          :aria-label="closeTitle"
          :title="closeTitle"
          @click="emit('close')"
        >
          <FtIcon :icon="['fas', 'xmark']" />
        </button>
        <div
          v-if="settingsMenuOpen"
          class="liveChatSettingsMenu panelMenu"
        >
          <FtToggleSwitch
            :label="t('Video.Show Live Chat Timestamps')"
            :default-value="showLiveChatTimestamps"
            :compact="true"
            @change="store.dispatch('updateShowLiveChatTimestamps', $event)"
          />
          <FtToggleSwitch
            :label="t('Video.Show Chat Badges')"
            :default-value="showBadges"
            :compact="true"
            @change="store.dispatch('updateShowTwitchChatBadges', $event)"
          />
          <FtToggleSwitch
            v-if="translationEnabled"
            :label="t('Video.Translate Chat Automatically')"
            :default-value="autoTranslateChat"
            :compact="true"
            @change="store.dispatch('updateAutoTranslateLiveChat', $event)"
          />
          <div class="chatEmoteSettings">
            <FtToggleSwitch
              v-for="option in emoteSettings"
              :key="option.setting"
              :label="option.label"
              :default-value="store.getters[option.getter]"
              :compact="true"
              @change="store.dispatch(option.updater, $event)"
            />
          </div>
        </div>
      </div>
    </header>
    <div
      ref="chatInner"
      class="twitchChatInner relative"
    >
      <!-- A phone sheet shows the header in its own title bar, like the watch page's chat. -->
      <Teleport
        v-if="!fullscreenOverlay"
        :to="phonePanelHeader || 'body'"
        :disabled="!phonePanelHeader"
      >
        <header class="titleContainer">
          <h4 class="title">
            <FtIcon
              v-if="phonePanelHeader"
              class="phonePanelTitleIcon"
              :icon="['fas', 'message']"
              aria-hidden="true"
            />{{ title }}
          </h4>
          <div
            ref="liveChatActionsRef"
            class="liveChatActions"
            @keydown.esc="closeSettingsMenu"
          >
            <button
              type="button"
              class="liveChatActionButton"
              :class="{ active: settingsMenuOpen }"
              :aria-label="t('Video.Live Chat Settings')"
              :title="t('Video.Live Chat Settings')"
              :aria-expanded="String(settingsMenuOpen)"
              @click="settingsMenuOpen = !settingsMenuOpen"
            >
              <FtIcon :icon="['fas', 'sliders']" />
            </button>
            <button
              v-if="!phonePanelHeader"
              type="button"
              class="liveChatActionButton"
              :aria-label="closeTitle"
              :title="closeTitle"
              @click="emit('close')"
            >
              <FtIcon :icon="['fas', 'xmark']" />
            </button>
            <div
              v-if="settingsMenuOpen"
              class="liveChatSettingsMenu panelMenu"
            >
              <FtToggleSwitch
                :label="t('Video.Show Live Chat Timestamps')"
                :default-value="showLiveChatTimestamps"
                :compact="true"
                @change="store.dispatch('updateShowLiveChatTimestamps', $event)"
              />
              <FtToggleSwitch
                :label="t('Video.Show Chat Badges')"
                :default-value="showBadges"
                :compact="true"
                @change="store.dispatch('updateShowTwitchChatBadges', $event)"
              />
              <FtToggleSwitch
                v-if="translationEnabled"
                :label="t('Video.Translate Chat Automatically')"
                :default-value="autoTranslateChat"
                :compact="true"
                @change="store.dispatch('updateAutoTranslateLiveChat', $event)"
              />
              <div class="chatEmoteSettings">
                <FtToggleSwitch
                  v-for="option in emoteSettings"
                  :key="option.setting"
                  :label="option.label"
                  :default-value="store.getters[option.getter]"
                  :compact="true"
                  @change="store.dispatch(option.updater, $event)"
                />
              </div>
            </div>
          </div>
        </header>
      </Teleport>
      <!-- Like on Twitch, a shared chat names the channels that share it. -->
      <details
        v-if="sharedChatEntries.length > 0"
        class="twitchSharedChat"
      >
        <summary class="twitchSharedChatSummary">
          <FtIcon
            class="twitchSharedChatIcon"
            :icon="['fas', 'comments']"
            aria-hidden="true"
          />
          <span class="twitchSharedChatTitle">{{ t('Twitch Chat.Shared Chat') }}</span>
          <span
            class="twitchSharedChatAvatars"
            aria-hidden="true"
          >
            <FtRetryImage
              v-for="{ channel } in sharedChatEntries"
              :key="channel.id"
              class="twitchSharedChatAvatar"
              :src="channel.avatar"
              :fallback-icon="['fas', 'circle-user']"
              :title="channel.name"
              referrerpolicy="no-referrer"
            />
          </span>
          <FtIcon
            class="twitchSharedChatChevron"
            :icon="['fas', 'angle-down']"
            aria-hidden="true"
          />
        </summary>
        <ul class="twitchSharedChatChannels">
          <li
            v-for="{ channel, tag, attributes } in sharedChatEntries"
            :key="channel.id"
            class="twitchSharedChatChannel"
          >
            <FtRetryImage
              class="twitchSharedChatAvatar"
              :src="channel.avatar"
              :fallback-icon="['fas', 'circle-user']"
              referrerpolicy="no-referrer"
            />
            <component
              :is="tag"
              v-bind="attributes"
              class="twitchSharedChatName"
              dir="auto"
            >
              {{ channel.name }}
            </component>
            <span
              v-if="showSharedChatViewers && channel.viewers !== null"
              class="twitchSharedChatViewers"
            ><FtIcon
              :icon="['fas', 'users']"
              aria-hidden="true"
            />{{ t('Global.Counts.Watching Count', { count: formatNumber(channel.viewers) }, channel.viewers) }}</span>
          </li>
        </ul>
      </details>
      <TwitchRewards
        v-if="rewardsOpen && account && (channelRewards || rewardsError)"
        ref="rewardsPanel"
        :rewards="channelRewards"
        :load-error="rewardsError"
        :account="account"
        :owned-emotes="ownedEmoteIds"
        :owned-emotes-failed="twitchEmotesFailed"
        :dark-theme="darkTheme"
        @close="closeRewards"
        @reload="loadRewards"
        @redeemed="handleRedeemed"
      />
      <!-- Hidden rather than removed while the rewards, a thread, or a card show, so the messages keep their scroll position -->
      <FtStatusMessage
        v-if="errorMessage"
        v-show="!rewardsOpen && !threadView && !userCard"
        class="liveChatError"
        role="alert"
        tone="neutral"
        :icon="['fas', 'comment-exclamation']"
        :message="errorMessage"
      />
      <FtStatusMessage
        v-else-if="visibleMessages.length === 0"
        v-show="!rewardsOpen && !threadView && !userCard"
        class="liveChatMessage"
        tone="neutral"
        :icon="['fas', 'comment']"
        :message="props.target.type === 'replay'
          ? t(&quot;Video['Live chat replay is enabled. Chat messages will appear here as the video plays.']&quot;)
          : chatCleared
            ? t('Twitch Chat.Chat Cleared')
            : t(&quot;Video['Live chat is enabled. Chat messages will appear here once sent.']&quot;)"
      />
      <div
        v-else
        class="liveChatBody"
        :class="{ chatViewConcealed: chatConcealed }"
      >
        <div
          ref="scrollport"
          v-overlay-scrollbars
          class="liveChatComments"
          :class="{ atLiveEdge: !showScrollToBottom }"
          tabindex="0"
          @scroll.passive="handleScroll"
          @wheel.passive="handleWheel"
          @pointerdown="handlePointerDown"
          @keydown="handleScrollKeydown"
        >
          <div
            ref="commentList"
            class="liveChatCommentList"
            @pointerover="activateRow"
            @focusin="activateRow"
            @pointerleave="leaveRows"
            @focusout="blurRows"
          >
            <TwitchChatMessage
              v-for="item in renderedMessages"
              :key="item.message.id"
              v-memo="[item, canReply, translationEnabled, chatTranslations.get(item.message.id)]"
              :item="item"
              :can-reply="canReply && item.replyable"
              :can-translate="translationEnabled && item.translatable"
              :translation="chatTranslations.get(item.message.id)"
              @reply="startReply"
              @open-thread="openThread"
              @open-user="openUserCard"
            />
          </div>
        </div>
      </div>
      <!-- Like the rewards, a thread shows in place of the messages, which keep their scroll position. -->
      <section
        v-if="threadView"
        class="twitchChatThread"
        :class="{ chatViewConcealed: userCard !== null }"
        :aria-labelledby="threadTitleId"
        @keydown.esc="closeThread"
      >
        <!-- It goes back to the messages; a close button here would sit right below the chat's own. -->
        <header class="twitchChatThreadHeader">
          <button
            ref="threadBackButton"
            type="button"
            class="liveChatActionButton"
            :aria-label="t('Back')"
            :title="t('Back')"
            @click="closeThread"
          >
            <FtIcon :icon="['fas', 'arrow-left']" />
          </button>
          <h4
            :id="threadTitleId"
            class="twitchChatThreadTitle"
          >
            {{ t('Twitch Chat.Thread') }}
          </h4>
        </header>
        <div
          ref="threadScrollport"
          v-overlay-scrollbars
          class="liveChatComments"
          tabindex="0"
        >
          <div
            ref="threadContent"
            class="liveChatCommentList"
            @pointerover="activateRow"
            @focusin="activateRow"
            @pointerleave="leaveRows"
            @focusout="blurRows"
          >
            <p
              v-if="threadView.missingStart"
              class="twitchChatThreadNote"
            >
              {{ t('Twitch Chat.Thread Start Missing') }}
            </p>
            <TwitchChatMessage
              v-for="item in threadView.items"
              :key="item.message.id"
              :item="item"
              :thread-id="threadView.id"
              :can-reply="canReply && item.replyable"
              :can-translate="translationEnabled && item.translatable"
              :translation="chatTranslations.get(item.message.id)"
              @reply="startReply"
              @open-user="openUserCard"
            />
          </div>
        </div>
      </section>
      <Teleport
        v-if="activeRow && translationEnabled && offersTranslation(activeRow.dataset.messageId)"
        :to="activeRow"
      >
        <button
          type="button"
          class="chatTranslateButton"
          :class="{ active: activeTranslation?.status === 'shown' }"
          :disabled="activeTranslation?.status === 'loading'"
          :aria-label="activeTranslateLabel"
          :title="activeTranslateLabel"
          @click="translateActiveRow"
        >
          <FtIcon
            :icon="['fas', 'language']"
            aria-hidden="true"
          />
        </button>
      </Teleport>
      <!-- Like a thread, a viewer's card shows in place of the messages. -->
      <TwitchUserCard
        v-if="userCard"
        ref="userCardPanel"
        :login="userCard.login"
        :name="userCardMessages.at(-1)?.name || userCard.name"
        :color="userCardItems.at(-1)?.nameColor || userCard.color || getTwitchNameColor('', userCard.login, darkTheme)"
        :channel-id="channelId"
        :items="userCardItems"
        :badges="userCardItems.at(-1)?.badges ?? []"
        :subscriber-months="userCardMessages.at(-1)?.subscriberMonths ?? null"
        :can-mention="canReply"
        @mention="mentionUser"
        @close="closeUserCard"
        @open-user="openUserCard"
      />
      <div
        v-if="showScrollToBottom"
        v-show="!rewardsOpen && !threadView && !userCard"
        class="scrollToBottom"
        :aria-label="t('Video.Scroll to Bottom')"
        role="button"
        tabindex="0"
        @click="scrollToBottom"
        @keydown.enter.space.prevent="scrollToBottom"
      >
        <FtIcon
          class="icon"
          :icon="['fas', 'arrow-down']"
        />
      </div>
    </div>
    <!-- The notice stays after signing out, as it can be about the last message sent -->
    <!-- The suggestions open above the composer, so they leave the reply in view. -->
    <div
      v-if="account || chatNotice"
      class="twitchChatComposer"
      :style="{ anchorName: suggestions.length > 0 ? suggestionsAnchor : null }"
    >
      <p
        v-if="account && chatModeLabels.length > 0"
        class="twitchChatModes"
      >
        <FtIcon
          class="twitchChatModesIcon"
          :icon="['fas', 'shield-halved']"
          aria-hidden="true"
        />
        <!-- Each mode wraps whole, unless it is wider than the chat -->
        <span>
          <span
            v-for="label in chatModeLabels"
            :key="label"
            class="twitchChatMode"
          >{{ label }}</span>
        </span>
      </p>
      <p
        v-if="chatNotice"
        class="twitchChatNotice"
        role="status"
      >
        {{ chatNotice }}
      </p>
      <FtEmotePicker
        v-if="account && showEmotePicker"
        :id="emotePickerId"
        ref="emotePicker"
        class="twitchEmotePicker"
        :label="t('Emote Picker.Emotes')"
        :sections="emotePickerSections"
        @select="insertEmote"
        @keydown.esc="closeEmotePicker"
      />
      <div
        v-if="account && replyTarget"
        class="twitchChatReplyBar"
      >
        <FtIcon
          class="twitchChatReplyBarIcon"
          :icon="['fas', 'reply']"
          aria-hidden="true"
        />
        <p class="twitchChatReplyBarText">
          <span class="twitchChatReplyBarName">{{ t('Twitch Chat.Replying To', { name: `@${replyTarget.name}` }) }}</span>
          <bdi>{{ replyTarget.text }}</bdi>
        </p>
        <button
          type="button"
          class="liveChatActionButton"
          :aria-label="t('Twitch Chat.Cancel Reply')"
          :title="t('Twitch Chat.Cancel Reply')"
          @click="cancelReply"
        >
          <FtIcon :icon="['fas', 'xmark']" />
        </button>
      </div>
      <div
        v-if="account && translateOutgoing"
        class="twitchChatTranslateBar"
      >
        <FtIcon
          class="twitchChatTranslateIcon"
          :icon="['fas', 'language']"
          aria-hidden="true"
        />
        <FtSelect
          class="twitchChatTranslateLanguage"
          size-to-content
          hide-label
          :placeholder="t('Twitch Chat.Translate Into')"
          :value="outgoingLanguage"
          :select-names="outgoingLanguageNames"
          :select-values="outgoingLanguageValues"
          @change="changeOutgoingLanguage"
        />
        <p
          class="twitchChatTranslatePreview"
          aria-live="polite"
        >
          <template v-if="outgoingLoading">
            {{ t('Video.Translating Chat Message') }}
          </template>
          <template v-else-if="outgoingError">
            {{ outgoingError }}
          </template>
          <template v-else-if="editedTranslation">
            {{ t('Twitch Chat.Edited Translation Hint') }}
          </template>
          <template v-else-if="outgoingPreview">
            <span class="twitchChatTranslatePreviewLabel">{{ t('Twitch Chat.Sends As') }}</span>
            <bdi :lang="outgoingPreview.language">{{ outgoingPreview.text }}</bdi>
          </template>
          <template v-else-if="translationService === 'device'">
            {{ t('Twitch Chat.Translation Preview Hint') }}
          </template>
          <!-- YouTube's service gets the message with the first Send, which says so first. -->
          <template v-else>
            {{ t('Twitch Chat.Translation Preview Hint YouTube') }}
          </template>
        </p>
        <button
          v-if="canEditTranslation"
          type="button"
          class="liveChatActionButton twitchChatEditTranslation"
          :aria-label="t('Twitch Chat.Edit Translation')"
          :title="t('Twitch Chat.Edit Translation')"
          @click="editOutgoingTranslation"
        >
          <FtIcon :icon="['fas', 'pen-to-square']" />
        </button>
        <button
          type="button"
          class="liveChatActionButton twitchChatStopTranslating"
          :aria-label="t('Twitch Chat.Stop Translating Your Messages')"
          :title="t('Twitch Chat.Stop Translating Your Messages')"
          @click="toggleOutgoingTranslation"
        >
          <FtIcon :icon="['fas', 'xmark']" />
        </button>
      </div>
      <div
        v-if="account"
        class="twitchChatComposerRow"
        @focusin="composerFocused = true"
        @focusout="composerFocused = false"
      >
        <TwitchChatComposer
          ref="composer"
          :label="t('Twitch Account.Send a Message', { name: account.name })"
          :placeholder="t('Twitch Account.Send a Message', { name: account.name })"
          :send-label="t('Twitch Account.Send')"
          :maxlength="MAX_MESSAGE_LENGTH"
          :disabled="!joined"
          :emotes="composerEmotes"
          :input-attributes="{
            'aria-autocomplete': 'list',
            'aria-controls': suggestions.length > 0 ? suggestionsId : null,
            'aria-activedescendant': suggestions.length > 0 ? `${suggestionsId}-${activeSuggestion}` : null
          }"
          @input="updateDraft"
          @send="sendComposerMessage"
          @keydown="handleComposerKeydown"
          @keyup="updateCaret"
          @pointerup="updateCaret"
        />
        <!-- The message box keeps the focus, so the names are picked with its keys. -->
        <ul
          v-if="suggestions.length > 0"
          :id="suggestionsId"
          ref="suggestionList"
          :popover="supportsAnchorPositioning ? 'manual' : null"
          :style="{ positionAnchor: supportsAnchorPositioning ? suggestionsAnchor : null }"
          class="twitchChatSuggestions"
          role="listbox"
          :aria-label="suggestionsLabel"
          @pointerdown.prevent
        >
          <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
          <li
            v-for="(suggestion, index) in suggestions"
            :id="`${suggestionsId}-${index}`"
            :key="suggestion.key"
            class="twitchChatSuggestion"
            :class="{ active: index === activeSuggestion }"
            role="option"
            tabindex="-1"
            :aria-selected="index === activeSuggestion"
            @click="insertSuggestion(suggestion)"
          >
            <img
              v-if="suggestion.src"
              class="twitchChatSuggestionEmote"
              :src="suggestion.src"
              :srcset="suggestion.srcset || undefined"
              alt=""
              referrerpolicy="no-referrer"
              decoding="async"
            >
            <bdi
              class="twitchChatSuggestionName"
              :style="suggestion.color ? { color: suggestion.color } : null"
            >{{ suggestion.name }}</bdi>
            <span
              v-if="suggestion.login && suggestion.name.toLowerCase() !== suggestion.login"
              class="twitchChatSuggestionLogin"
            >{{ suggestion.login }}</span>
            <span
              v-if="suggestion.description"
              class="twitchChatSuggestionDescription"
            >{{ suggestion.description }}</span>
          </li>
        </ul>
        <span
          v-if="charactersLeft <= COUNTDOWN_FROM"
          class="twitchChatCounter"
          :class="{ full: charactersLeft === 0 }"
          :title="t('Twitch Chat.Characters Left', { count: formatNumber(charactersLeft) }, charactersLeft)"
          :aria-label="t('Twitch Chat.Characters Left', { count: formatNumber(charactersLeft) }, charactersLeft)"
          role="img"
        >{{ formatNumber(charactersLeft) }}</span>
        <button
          v-if="translationEnabled"
          type="button"
          class="liveChatActionButton"
          :class="{ active: translateOutgoing }"
          :aria-pressed="String(translateOutgoing)"
          :aria-label="t('Twitch Chat.Translate Your Messages')"
          :title="t('Twitch Chat.Translate Your Messages')"
          @click="toggleOutgoingTranslation"
        >
          <FtIcon :icon="['fas', 'language']" />
        </button>
        <button
          v-if="canPickEmotes"
          ref="emotePickerButton"
          type="button"
          class="liveChatActionButton twitchEmotePickerButton"
          :class="{ active: showEmotePicker }"
          :aria-label="t('Emote Picker.Emotes')"
          :title="t('Emote Picker.Emotes')"
          :aria-expanded="String(showEmotePicker)"
          :aria-controls="showEmotePicker ? emotePickerId : undefined"
          @click="toggleEmotePicker"
        >
          <FtIcon :icon="['fas', 'face-smile']" />
        </button>
        <button
          v-if="channelRewards || rewardsError"
          ref="rewardsButton"
          type="button"
          class="liveChatActionButton"
          :class="{ active: rewardsOpen }"
          :aria-label="rewardsLabel"
          :title="rewardsLabel"
          :aria-expanded="String(rewardsOpen)"
          @click="toggleRewards"
        >
          <FtIcon :icon="['fas', 'coins']" />
        </button>
      </div>
    </div>
    <FtPanelResizeHandle
      v-model="chatSize"
      :target="chatCard?.$el"
      :scroller="scrollport"
      :min="240"
      :disabled="fullscreenOverlay"
    />
  </FtCard>
</template>

<script setup>
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'
import FtCard from '../../components/ft-card/ft-card.vue'
import FtPanelResizeHandle from '../../components/FtPanelResizeHandle/FtPanelResizeHandle.vue'
import FtStatusMessage from '../../components/FtStatusMessage/FtStatusMessage.vue'
import FtToggleSwitch from '../../components/FtToggleSwitch/FtToggleSwitch.vue'
import FtRetryImage from '../../components/FtRetryImage.vue'
import { clampOverlayScrollTop, restoreOverlayScrollTop, scrollOverlayToEnd } from '../../helpers/overlayScrollbars'
import { isComposingKey } from '../../helpers/imeComposition'
import { listenForOutsidePress } from '../../helpers/outsidePress'
import { formatTime } from '../../helpers/dateFormat'
import { formatDurationAsTimestamp, formatNumber } from '../../helpers/utils'
import store from '../../store/index'
import { fetchTwitchBlockedUsers, fetchTwitchBroadcasterLanguage, fetchTwitchRecentMessages, fetchTwitchSharedChat, fetchTwitchVerifiedAccountsOnly, getReplyMentionLength, mentionsTwitchAccount, parseTwitchAction, parseTwitchChatColor, parseTwitchChatNotice, parseTwitchChatRemoval, parseTwitchIrcCommand, parseTwitchIrcMessage, parseTwitchMembership, parseTwitchRoomId, parseTwitchRoomState, parseTwitchUserNotice, setTwitchChatColor } from './twitchChat'
import { getTwitchNameColor, loadTwitchCheermotes, splitTwitchMessageText } from './twitchMessageParts'
import { getFrequentTwitchEmotes, recordTwitchEmoteUses, STORAGE_KEY as FREQUENT_EMOTES_KEY } from './twitchFrequentEmotes'
import TwitchUserCard from './TwitchUserCard.vue'
import { findTwitchEmotesByName, loadEmoteMap, splitTwitchMessage } from './twitchEmotes'
import { loadTwitchBadges, parseTwitchBadgesTag } from './twitchBadges'
import { getTwitchAccount, getTwitchChannelEmotes, handleEndedTwitchSignIn, withTwitchAccount } from '../../helpers/twitchAccount'
import { getTwitchEmoteImage } from '../../../twitchChannelEmotes'
import FtEmotePicker from '../../components/FtEmotePicker/FtEmotePicker.vue'
import { appFetch } from '../../helpers/appFetch'
import { getTwitchReplayPage } from './twitchChatReplay'
import TwitchRewards from './TwitchRewards.vue'
import TwitchChatMessage from './TwitchChatMessage.vue'
import TwitchChatComposer from './TwitchChatComposer.vue'
import { MAX_AUTOMATIC_CANDIDATES, useChatTranslation } from '../../composables/useChatTranslation'
import { useActiveChatRow } from '../../composables/useActiveChatRow'
import { MODEL_LANGUAGES, toModelLanguage } from '../../helpers/translation/languages'
import { TranslationDownloadNotConfirmedError } from '../../helpers/translation/downloadConfirmation'
import { normalizeYouTubeCaptionLanguageCode } from '../../helpers/player/youtubeCaptionLanguages'
import FtSelect from '../../components/FtSelect/FtSelect.vue'
import { supportsAnchorPositioning } from '../../helpers/anchoredPosition'
import { fetchTwitchChannelRewards } from '../../../twitchAccount.js'
import { isAppHidden } from '../../helpers/appVisibility'
import { MAX_LIVE_CHAT_ROWS, useLiveChatList } from '../../composables/useLiveChatList'
import { usePanelSize } from '../../composables/usePanelSize'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { tabPresentedKey } from '../../tabs/TabContext'
import { getPlatformChannelRoute } from '../../../platforms/routes'
import { isPlatformEnabled } from '../../helpers/enabledPlatforms'
import { getTwitchChannelUrl } from '../../../twitchUrls'

const phonePanelHeader = inject('phonePanelHeader', null)
const isTabPresented = inject(tabPresentedKey, null)
const props = defineProps({
  target: { type: Object, required: true },
  /**
   * The chat that was saved with a downloaded VOD, which replays instead of Twitch's
   * @type {import('vue').PropType<import('../../composables/useSavedTwitchChat').SavedTwitchChat | null>}
   */
  savedChat: { type: Object, default: null },
  /** The second of the VOD that the media starts at, above 0 when it plays a part of it */
  timeOffset: { type: Number, default: 0 },
  /** The streamer's display name, as they can be mentioned before they write */
  channelName: { type: String, default: '' },
  fullscreenOverlay: { type: Boolean, default: false },
  currentTime: { type: [Number, Function], default: 0 },
  seekCount: { type: Number, default: 0 },
  seeking: { type: Boolean, default: false }
})

const replaySecond = computed(() => {
  if (props.target.type !== 'replay') return 0
  return Math.floor((typeof props.currentTime === 'function' ? props.currentTime() : props.currentTime) + props.timeOffset)
})
/** The images in the file of a saved chat, which show without asking anyone for them */
const savedImages = computed(() => props.savedChat?.file.value?.images ?? null)
/** Until the file is read, nothing loads that it may hold */
const savedChatLoading = computed(() => props.savedChat?.loading.value === true)

const { t, locale } = useI18n()
const chatCard = useTemplateRef('chatCard')
/** The chat's height from its resize handle */
const chatSize = usePanelSize('opentubex-twitch-chat-panel-height')
const title = computed(() => props.target.type === 'replay' ? t('Video.Live Chat Replay') : t('Video.Live Chat'))
const closeTitle = computed(() => props.target.type === 'replay' ? t('Video.Close Live Chat Replay') : t('Video.Close Live Chat'))
const showLiveChatTimestamps = computed(() => store.getters.getShowLiveChatTimestamps)
const timeFormat = computed(() => store.getters.getTimeFormat)
const emit = defineEmits(['close'])
const errorMessage = ref('')
/** A moderator cleared the chat, which says so until the next message */
const chatCleared = ref(false)
// Messages never change, so only the list itself needs to be reactive.
const messages = shallowRef([])
const settingsMenuOpen = ref(false)

/**
 * Escape closes an open settings menu without also closing the sheet or
 * leaving fullscreen. Otherwise it keeps its usual meaning.
 * @param {KeyboardEvent} event
 */
function closeSettingsMenu(event) {
  if (!settingsMenuOpen.value) return
  event.stopPropagation()
  event.preventDefault()
  settingsMenuOpen.value = false
}
const liveChatActionsRef = useTemplateRef('liveChatActionsRef')
// Fullscreen docks stop pointer events from bubbling, so capture them first.
const stopOutsidePress = listenForOutsidePress(event => {
  if (!liveChatActionsRef.value?.contains(event.target)) settingsMenuOpen.value = false
}, true)
const scrollport = useTemplateRef('scrollport')
const chatInner = useTemplateRef('chatInner')
const commentList = useTemplateRef('commentList')
const liveChatList = useLiveChatList({
  scroller: scrollport,
  content: commentList,
  // The messages still take new ones behind a thread or a card, which hide only them.
  visibilityElement: chatInner,
  deliver: addMessages,
  trimToLiveEdge: trimLiveMessagesToLiveEdge
})
const { showScrollToBottom, handleScroll, handleWheel, handlePointerDown, handleScrollKeydown, scheduleScrollSync } = liveChatList
/** The messages hide behind the rewards, a thread, or a card. */
const chatConcealed = computed(() => rewardsOpen.value || threadView.value !== null || userCard.value !== null)
// Replays recompute this every second of playback, which mostly shows the
// same messages, so the list keeps its array until they change.
const visibleMessages = computed(previous => {
  if (props.target.type === 'live') return messages.value
  if (props.seeking) return previous?.length === 0 ? previous : []
  const next = messages.value.filter(message => message.offset <= replaySecond.value).slice(-500)
  return previous?.length === next.length && next.every((message, index) => message === previous[index]) ? previous : next
})

let socket = null
/** Twitch's longest chat message */
const MAX_MESSAGE_LENGTH = 500
// The account that writes in a live chat
const account = computed(() => props.target.type === 'live' ? getTwitchAccount() : null)
const joined = ref(false)
const chatNotice = ref('')
/** @type {import('vue').Ref<import('./twitchChat').TwitchChatModes & { verifiedOnly: boolean }>} */
const chatModes = ref({ emoteOnly: false, subscribersOnly: false, uniqueMessages: false, followersOnlyMinutes: -1, slowSeconds: 0, verifiedOnly: false })
// Like on Twitch, the modes show before writing runs into them.
const chatModeLabels = computed(() => {
  const modes = chatModes.value
  const labels = []
  if (modes.followersOnlyMinutes === 0) labels.push(t('Twitch Chat.Followers Only'))
  else if (modes.followersOnlyMinutes > 0) labels.push(t('Twitch Chat.Followers Only For', { duration: formatModeDuration(modes.followersOnlyMinutes * 60) }))
  if (modes.subscribersOnly) labels.push(t('Twitch Chat.Subscribers Only'))
  if (modes.verifiedOnly) labels.push(t('Twitch Chat.Verified Accounts Only'))
  if (modes.emoteOnly) labels.push(t('Twitch Chat.Emote Only'))
  if (modes.uniqueMessages) labels.push(t('Twitch Chat.Unique Messages'))
  if (modes.slowSeconds > 0) labels.push(t('Twitch Chat.Slow Mode', { duration: formatModeDuration(modes.slowSeconds) }))
  return labels
})
const MODE_DURATION_UNITS = [['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3600], ['minute', 60], ['second', 1]]

/**
 * Twitch offers durations such as 30 seconds, 10 minutes, or 3 months.
 * @param {number} seconds
 */
function formatModeDuration(seconds) {
  const [unit, size] = MODE_DURATION_UNITS.find(([, size]) => seconds % size === 0)
  return new Intl.NumberFormat(locale.value, { style: 'unit', unit, unitDisplay: 'long' }).format(seconds / size)
}

let verifiedOnlyGeneration = 0
async function loadVerifiedOnly() {
  const generation = ++verifiedOnlyGeneration
  const signedIn = account.value
  if (!signedIn) return
  try {
    const verifiedOnly = await withTwitchAccount(current => fetchTwitchVerifiedAccountsOnly(appFetch, current.accessToken, props.target.id), signedIn)
    if (generation === verifiedOnlyGeneration && !stopped) chatModes.value = { ...chatModes.value, verifiedOnly }
  } catch (error) {
    if (generation === verifiedOnlyGeneration && !stopped) console.warn('Could not load the Twitch chat settings', error)
  }
}
const composer = useTemplateRef('composer')
const emotePickerId = useId()

/** @type {import('vue').Ref<import('../../../twitchAccount.js').TwitchChannelRewards | null>} null on channels without channel points */
const channelRewards = ref(null)
const rewardsOpen = ref(false)
const rewardsError = ref('')
const rewardsPanel = useTemplateRef('rewardsPanel')
const rewardsButton = useTemplateRef('rewardsButton')
let rewardsGeneration = 0
const rewardsLabel = computed(() => channelRewards.value
  ? t('Twitch Account.Points Balance', {
      name: channelRewards.value.pointsName || t('Twitch Account.Channel Points'),
      points: formatNumber(channelRewards.value.balance)
    })
  : t('Twitch Account.Channel Points'))
// A background tab or app skips refreshes and catches up once it shows again.
let rewardsRefreshSkipped = false
function refreshRewards() {
  rewardsRefreshSkipped = isAppHidden() || isTabPresented?.value === false
  if (rewardsRefreshSkipped) return
  loadRewards()
  if (twitchEmotesFailed.value) loadTwitchEmotes(false)
}
// Points arrive and cooldowns end while the rewards show.
const REWARDS_REFRESH_MS = 60_000
let rewardsTimer = null
watch(rewardsOpen, open => {
  clearInterval(rewardsTimer)
  rewardsTimer = open ? setInterval(refreshRewards, REWARDS_REFRESH_MS) : null
})

/**
 * Loads the account's points and the channel's rewards, as both change while watching.
 */
async function loadRewards() {
  const signedIn = account.value
  const generation = ++rewardsGeneration
  if (!signedIn) {
    channelRewards.value = null
    rewardsOpen.value = false
    return
  }
  try {
    const rewards = await withTwitchAccount(current => fetchTwitchChannelRewards(appFetch, current.accessToken, props.target.id), signedIn)
    if (generation !== rewardsGeneration || stopped) return
    channelRewards.value = rewards
    rewardsError.value = ''
    if (!rewards) rewardsOpen.value = false
  } catch (error) {
    if (generation !== rewardsGeneration || stopped) return
    console.warn('Could not load the Twitch channel rewards', error)
    rewardsError.value = t('Twitch Account.Rewards Failed', { error: error?.message ?? String(error) })
  }
}

async function toggleRewards() {
  if (rewardsOpen.value) {
    closeRewards()
    return
  }
  rewardsOpen.value = true
  showEmotePicker.value = false
  openThreadId.value = null
  userCard.value = null
  const loading = loadRewards()
  // The emote rewards wait for the account's emotes, which can have failed to load.
  if (twitchEmotesFailed.value) loadTwitchEmotes(false)
  await nextTick()
  rewardsPanel.value?.focus()
  // After a failed load, the rewards only show once they load again.
  if (document.activeElement !== rewardsButton.value) return
  await loading
  await nextTick()
  if (rewardsOpen.value && document.activeElement === rewardsButton.value) rewardsPanel.value?.focus()
}

async function closeRewards() {
  rewardsOpen.value = false
  await nextTick()
  rewardsButton.value?.focus()
}

/**
 * @param {string} notice
 * @param {boolean} unlockedEmote whether the account can now send another emote
 */
function handleRedeemed(notice, unlockedEmote) {
  chatNotice.value = notice
  closeRewards()
  loadRewards()
  if (unlockedEmote) loadTwitchEmotes(true)
}
/**
 * @typedef {import('./twitchChat').TwitchChatReply} TwitchChatReply
 * @typedef {{ source: string, language: string }} EditedTranslation what the user typed, and the language of the translation they edited
 * @typedef {{ text: string, reply: TwitchChatReply | null, action?: boolean, source?: string | null, edit?: EditedTranslation | null }} OutgoingMessage
 */
/**
 * The message sent, until Twitch confirms or refuses it. Twitch drops some
 * messages without saying so, and its confirmations don't name the message,
 * so only one is on its way at a time.
 * @type {OutgoingMessage | null}
 */
let pendingMessage = null
let pendingTimer = null
/** @type {OutgoingMessage | null} the message sent while another was on its way, which follows it */
let queuedMessage = null
/** What the message box holds */
let draft = ''
const CONFIRMATION_TIMEOUT_MS = 10_000
/** IDs Twitch confirmed, as it can send a confirmation again */
let confirmedIds = new Set()
let ownColor = ''
let retryTimer = null
let stopped = false
let replayGeneration = 0
/** @type {number | { index: number } | null} where the next page of the replay starts */
let nextPosition = null
let fetchedUntil = 0
let fetching = false
let exhausted = false
const MAX_REPLAY_BUFFER_MESSAGES = 1000
const REPLAY_AHEAD_SECONDS = 20

/** Each emote service is opt-in, as it learns the channel and the user's IP address. */
const emoteSettings = computed(() => [
  { setting: 'showTwitchChatEmotes', label: t('Video.Chat Emotes.Twitch'), getter: 'getShowTwitchChatEmotes', updater: 'updateShowTwitchChatEmotes', provider: null },
  { setting: 'showBttvChatEmotes', label: t('Video.Chat Emotes.BetterTTV'), getter: 'getShowBttvChatEmotes', updater: 'updateShowBttvChatEmotes', provider: 'bttv' },
  { setting: 'showFfzChatEmotes', label: t('Video.Chat Emotes.FrankerFaceZ'), getter: 'getShowFfzChatEmotes', updater: 'updateShowFfzChatEmotes', provider: 'ffz' },
  { setting: 'show7tvChatEmotes', label: t('Video.Chat Emotes.SevenTV'), getter: 'getShow7tvChatEmotes', updater: 'updateShow7tvChatEmotes', provider: '7tv' }
])
const showTwitchEmotes = computed(() => store.getters.getShowTwitchChatEmotes)
const emoteProviders = computed(() => emoteSettings.value
  .filter(option => option.provider !== null && store.getters[option.getter])
  .map(option => option.provider))
/** The channel's Twitch user ID, which names its emotes on the other services */
const channelId = ref(null)
/** The other services' emotes by name */
const emotes = shallowRef(new Map())
let emoteGeneration = 0
watch([() => emoteProviders.value.join(), channelId, savedImages, savedChatLoading], async () => {
  const generation = ++emoteGeneration
  const providers = emoteProviders.value
  // The emotes that other tools saved don't name their service, so they show with any of them.
  const shows = emote => emote.provider === undefined ? providers.length > 0 : providers.includes(emote.provider)
  // A service turned off stops showing its emotes while the others load.
  if ([...emotes.value.values()].some(emote => !shows(emote))) {
    emotes.value = new Map([...emotes.value].filter(([, emote]) => shows(emote)))
  }
  if (savedChatLoading.value) return
  const online = providers.filter(provider => !savedImages.value?.services.has(provider))
  const loaded = online.length === 0 ? new Map() : await loadEmoteMap(appFetch, online, channelId.value)
  if (generation !== emoteGeneration || stopped) return
  for (const [name, emote] of savedImages.value?.thirdParty ?? []) {
    if (shows(emote)) loaded.set(name, emote)
  }
  emotes.value = loaded
}, { immediate: true })

/** Like the emotes, the badges are opt-in, as their images tell Twitch's image servers the user's IP address. */
const showBadges = computed(() => store.getters.getShowTwitchChatBadges)
/** @type {import('vue').ShallowRef<import('./twitchBadges').TwitchBadgeMap>} */
const badgeMap = shallowRef(new Map())
let badgeGeneration = 0
watch([showBadges, channelId, savedImages, savedChatLoading], async () => {
  const generation = ++badgeGeneration
  if (!showBadges.value) {
    badgeMap.value = new Map()
    return
  }
  if (savedChatLoading.value) return
  if (savedImages.value?.services.has('badges')) {
    badgeMap.value = savedImages.value.badges
    return
  }
  try {
    const loaded = await loadTwitchBadges(appFetch, channelId.value)
    if (generation === badgeGeneration && !stopped) badgeMap.value = loaded
  } catch (error) {
    console.warn('Could not load the Twitch chat badges', error)
  }
}, { immediate: true })

/**
 * The channels that share their chat with this one, null while it shares it with none
 * @type {import('vue').ShallowRef<import('./twitchChat').TwitchSharedChatChannel[] | null>}
 */
const sharedChat = shallowRef(null)
/**
 * The channels that share the chat by their Twitch user ID, for the messages
 * sent in them. It stays the same while only their viewers change, so the
 * messages don't render again.
 */
const sharedChannels = computed(previous => {
  const channels = (sharedChat.value ?? []).map(({ id, login, name, avatar }) => ({ id, login, name, avatar }))
  const signature = JSON.stringify(channels)
  if (previous?.signature === signature) return previous
  return Object.assign(new Map(channels.map(channel => [channel.id, channel])), { signature })
})
/** The IDs of the other channels that share the chat, which stay the same while their viewers change */
const partnerIds = computed(previous => {
  const ids = (sharedChat.value ?? []).map(channel => channel.id).filter(id => id !== channelId.value).sort()
  return previous?.join() === ids.join() ? previous : ids
})
const showSharedChatViewers = computed(() => !store.getters.getHideVideoViews)
// Viewers and channels come and go while the chat is shared.
const SHARED_CHAT_REFRESH_MS = 60_000
/** Messages from a channel the session doesn't list yet ask again, but not more often than this */
const SHARED_CHAT_RETRY_MS = 15_000
let sharedChatGeneration = 0
let sharedChatTimer = null
let sharedChatLoadedAt = -Infinity
let sharedChatRefreshSkipped = false

async function loadSharedChat() {
  const id = channelId.value
  if (props.target.type !== 'live' || id === null || stopped) return
  clearTimeout(sharedChatTimer)
  sharedChatTimer = null
  // A background tab or app catches up once it shows again.
  sharedChatRefreshSkipped = isAppHidden() || isTabPresented?.value === false
  if (sharedChatRefreshSkipped) return
  const generation = ++sharedChatGeneration
  sharedChatLoadedAt = performance.now()
  let shared = sharedChat.value
  try {
    shared = await fetchTwitchSharedChat(appFetch, id)
  } catch (error) {
    if (generation === sharedChatGeneration && !stopped) console.warn('Could not load the channels that share the Twitch chat', error)
  }
  if (generation !== sharedChatGeneration || stopped) return
  sharedChat.value = shared
  // A chat that isn't shared asks again once its messages show it is.
  if (shared !== null) sharedChatTimer = setTimeout(loadSharedChat, SHARED_CHAT_REFRESH_MS)
}
// Right away, so the messages that come with the channel's ID don't ask again.
watch(channelId, loadSharedChat, { flush: 'sync' })

/**
 * In a shared chat, every message names the channel it was sent in.
 * @param {{ sourceRoomId?: string }} message
 */
function noteSharedChatMessage(message) {
  const room = message.sourceRoomId
  if (room === undefined) return
  const known = sharedChat.value !== null && (room === channelId.value || sharedChannels.value.has(room))
  if (!known && performance.now() - sharedChatLoadedAt >= SHARED_CHAT_RETRY_MS) loadSharedChat()
}

/**
 * The emotes of the other services and the badges of each channel that shares
 * the chat, as its messages show those of the channel they were sent in.
 * @type {import('vue').ShallowRef<Map<string, Map<string, any>>>}
 */
const partnerEmotes = shallowRef(new Map())
let partnerEmoteGeneration = 0
watch([() => emoteProviders.value.join(), partnerIds], async () => {
  const generation = ++partnerEmoteGeneration
  const providers = emoteProviders.value
  const ids = partnerIds.value
  if (providers.length === 0 || ids.length === 0) {
    partnerEmotes.value = new Map()
    return
  }
  // Like the channel's own, a service turned off stops showing its emotes while the others load.
  const keep = emote => providers.includes(emote.provider)
  if ([...partnerEmotes.value.values()].some(map => [...map.values()].some(emote => !keep(emote)))) {
    partnerEmotes.value = new Map([...partnerEmotes.value].map(([id, map]) => [id, new Map([...map].filter(([, emote]) => keep(emote)))]))
  }
  const maps = await Promise.all(ids.map(id => loadEmoteMap(appFetch, providers, id)))
  if (generation === partnerEmoteGeneration && !stopped) partnerEmotes.value = new Map(ids.map((id, index) => [id, maps[index]]))
})
/** @type {import('vue').ShallowRef<Map<string, import('./twitchBadges').TwitchBadgeMap>>} */
const partnerBadges = shallowRef(new Map())
let partnerBadgeGeneration = 0
watch([showBadges, partnerIds], async () => {
  const generation = ++partnerBadgeGeneration
  const ids = partnerIds.value
  if (!showBadges.value || ids.length === 0) {
    partnerBadges.value = new Map()
    return
  }
  try {
    const maps = await Promise.all(ids.map(id => loadTwitchBadges(appFetch, id)))
    if (generation === partnerBadgeGeneration && !stopped) partnerBadges.value = new Map(ids.map((id, index) => [id, maps[index]]))
  } catch (error) {
    console.warn('Could not load the Twitch chat badges of the channels that share the chat', error)
  }
})

/** The channels that share the chat, which open in the app when it shows Twitch's channels */
const sharedChatEntries = computed(() => (sharedChat.value ?? []).map(channel => ({
  channel,
  ...(isPlatformEnabled('twitch')
    ? { tag: 'router-link', attributes: { to: getPlatformChannelRoute('twitch', channel.id), 'data-tab-title': channel.name || null } }
    : { tag: 'a', attributes: { href: getTwitchChannelUrl(channel.login), target: '_blank', rel: 'noopener noreferrer' } })
})))

// Twitch draws some emotes differently on dark backgrounds.
const isDarkTheme = () => getComputedStyle(document.body).getPropertyValue('--native-color-scheme').trim() === 'dark'
const darkTheme = ref(isDarkTheme())
const themeObserver = new MutationObserver(() => { darkTheme.value = isDarkTheme() })
themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-system-theme', 'data-custom-theme'] })

/** The signed-in account, whose mentions stand out in live chats and replays */
const accountLogin = computed(() => getTwitchAccount()?.login ?? '')
/** Twitch message IDs, which replies name, unlike the IDs made up for messages without one */
const REPLYABLE_ID = /^[\w-]{1,64}$/

const NO_ASSETS = new Map()
let partsCache = { key: '', savedImages: null, emotes: null, ownEmotes: null, badges: null, otherEmotes: null, otherBadges: null, shared: null, cheermotes: null, rewardTitles: null, rendered: new WeakMap() }

/**
 * The cheermotes of the channels whose chat this is, by channel ID, which load
 * with each channel's first cheer. In a shared chat, a cheer shows those of the
 * channel it was sent in.
 * @type {import('vue').ShallowRef<Map<string, Map<string, import('./twitchMessageParts').Cheermote>>>}
 */
const cheermotes = shallowRef(new Map())
/** The channels whose cheermotes load or loaded */
const cheermoteChannels = new Set()

/**
 * @param {{ bits?: number, sourceRoomId?: string }} message
 */
function loadCheermotesFor(message) {
  const id = message.sourceRoomId ?? channelId.value
  if (!message.bits || id === null || cheermoteChannels.has(id)) return
  cheermoteChannels.add(id)
  loadTwitchCheermotes(appFetch, id).then(loaded => {
    if (!stopped) cheermotes.value = new Map(cheermotes.value).set(id, loaded)
  }, error => {
    // The next cheer asks again.
    cheermoteChannels.delete(id)
    console.warn('Could not load the Twitch cheermotes', error)
  })
}

/**
 * The titles of the channel's rewards by ID, for the messages sent with one.
 * They stay the same while only the points change, so the messages don't render again.
 */
const rewardTitles = computed(previous => {
  const titles = (channelRewards.value?.rewards ?? []).filter(reward => reward.title).map(reward => [reward.id, reward.title])
  const signature = JSON.stringify(titles)
  if (previous?.signature === signature) return previous
  return Object.assign(new Map(titles), { signature })
})

const NOTICE_ICONS = {
  sub: 'star',
  subgift: 'gift',
  submysterygift: 'gift',
  raid: 'users',
  newchatter: 'user-plus',
  watchstreak: 'fire',
  bitsbadge: 'gem',
  giftupgrade: 'gift',
  primeupgrade: 'star',
  payforward: 'gift',
  other: 'circle-info',
  timeout: 'clock',
  ban: 'ban'
}
/** Stands for the name in a sentence, which shows it as a button */
const NAME_SLOT = '\u0000'
/** The login Twitch gives anonymous gifts */
const ANONYMOUS_GIFTER = 'ananonymousgifter'

/**
 * The sentence that says what a notice is about, around the name of whom it is about.
 * @param {any} notice
 * @param {{ login: string, name: string, color: string }} target
 * @returns {{ icon: string, before: string, after: string, target: { login: string, name: string, color: string } | null } | null}
 */
function describeNotice(notice, target) {
  const anonymous = target.login === ANONYMOUS_GIFTER
  const name = anonymous ? t('Twitch Chat.Notices.Anonymous Gifter') : NAME_SLOT
  const tier = notice.tier
  let sentence
  switch (notice.type) {
    case 'sub':
      sentence = tier === 'prime'
        ? t('Twitch Chat.Notices.Subscribed With Prime', { name })
        : t('Twitch Chat.Notices.Subscribed', { name, tier })
      if (notice.months > 1) sentence += ` ${t('Twitch Chat.Notices.Subscription Months', { count: formatNumber(notice.months) }, notice.months)}`
      break
    case 'subgift':
      sentence = t('Twitch Chat.Notices.Gifted Subscription', { name, tier: tier === 'prime' ? '1' : tier, recipient: notice.recipient })
      break
    case 'submysterygift':
      sentence = t('Twitch Chat.Notices.Gifting Subscriptions', { name, tier: tier === 'prime' ? '1' : tier, count: formatNumber(notice.count) }, notice.count)
      break
    case 'raid':
      sentence = t('Twitch Chat.Notices.Raid', { name, count: formatNumber(notice.viewers) }, notice.viewers)
      break
    case 'newchatter':
      sentence = t('Twitch Chat.Notices.New Chatter', { name })
      break
    case 'watchstreak':
      sentence = t('Twitch Chat.Notices.Watch Streak', { name, count: formatNumber(notice.count) }, notice.count)
      break
    case 'bitsbadge':
      sentence = t('Twitch Chat.Notices.Bits Badge', { name, count: formatNumber(notice.bits) })
      break
    case 'giftupgrade':
      sentence = notice.gifter
        ? t('Twitch Chat.Notices.Gift Upgrade', { name, gifter: notice.gifter })
        : t('Twitch Chat.Notices.Anonymous Gift Upgrade', { name })
      break
    case 'primeupgrade':
      sentence = t('Twitch Chat.Notices.Prime Upgrade', { name, tier: tier === 'prime' ? '1' : tier })
      break
    case 'payforward':
      sentence = notice.recipient
        ? t('Twitch Chat.Notices.Paying Forward To', { name, recipient: notice.recipient })
        : t('Twitch Chat.Notices.Paying Forward', { name })
      break
    case 'timeout':
      sentence = t('Twitch Chat.Notices.Timed Out', { name, duration: formatModeDuration(notice.duration) })
      break
    case 'ban':
      sentence = t('Twitch Chat.Notices.Banned', { name })
      break
    default:
      // Twitch's own words, for the events the app doesn't name
      return notice.system ? { icon: NOTICE_ICONS.other, before: notice.system, after: '', target: null } : null
  }
  const slot = sentence.indexOf(NAME_SLOT)
  if (anonymous || slot === -1) return { icon: NOTICE_ICONS[notice.type], before: sentence, after: '', target: null }
  return { icon: NOTICE_ICONS[notice.type], before: sentence.slice(0, slot), after: sentence.slice(slot + 1), target }
}

/**
 * Each message's parts, badges, style, and timestamp, computed once per display configuration.
 * @returns {(message: any) => any}
 */
function getMessageRenderer() {
  const thirdParty = emotes.value
  const twitch = showTwitchEmotes.value
  const dark = darkTheme.value
  const own = ownEmotes.value
  const badges = badgeMap.value
  const otherEmotes = partnerEmotes.value
  const otherBadges = partnerBadges.value
  const shared = sharedChannels.value
  const ownRoom = channelId.value
  const login = accountLogin.value
  const showTimestamps = showLiveChatTimestamps.value
  const currentLocale = locale.value
  const currentTimeFormat = showTimestamps ? timeFormat.value : ''
  const channelCheermotes = cheermotes.value
  const titles = rewardTitles.value
  const saved = savedImages.value
  const cacheKey = `${twitch}|${dark}|${showTimestamps}|${currentLocale}|${currentTimeFormat}|${login}|${ownRoom}|${props.timeOffset}`
  if (partsCache.key !== cacheKey || partsCache.savedImages !== saved || partsCache.emotes !== thirdParty || partsCache.ownEmotes !== own || partsCache.badges !== badges ||
    partsCache.otherEmotes !== otherEmotes || partsCache.otherBadges !== otherBadges || partsCache.shared !== shared ||
    partsCache.cheermotes !== channelCheermotes || partsCache.rewardTitles !== titles) {
    partsCache = { key: cacheKey, savedImages: saved, emotes: thirdParty, ownEmotes: own, badges, otherEmotes, otherBadges, shared, cheermotes: channelCheermotes, rewardTitles: titles, rendered: new WeakMap() }
  }
  const cache = partsCache.rendered
  return message => {
    let rendered = cache.get(message)
    if (rendered !== undefined) return rendered
    // Messages sent in another channel that shares the chat show its emotes and badges, and its avatar.
    const room = message.sourceRoomId !== undefined && message.sourceRoomId !== ownRoom ? message.sourceRoomId : null
    const source = room === null ? null : shared.get(room) ?? null
    // Until the other channel's emotes and badges load, its messages show none of this channel's.
    const messageEmotes = room === null ? thirdParty : otherEmotes.get(room) ?? NO_ASSETS
    const messageBadges = room === null ? badges : otherBadges.get(room) ?? NO_ASSETS
    // The account's own messages find their emotes by name, once the account's emotes load.
    const twitchEmotes = message.own ? findTwitchEmotesByName(message.text, own) : message.emotes
    const rawParts = splitTwitchMessage(message.text, twitch ? twitchEmotes : undefined, messageEmotes, dark, saved?.twitch)
    // A reply shows whom it answers, so it leaves out the mention that starts it.
    const mentionLength = message.reply ? getReplyMentionLength(message.text, message.reply) : 0
    if (rawParts !== null && mentionLength > 0 && rawParts[0]?.type === 'text' && rawParts[0].text.length >= mentionLength) {
      rawParts[0] = { type: 'text', text: rawParts[0].text.slice(mentionLength) }
    }
    const emoteParts = rawParts === null
      ? null
      : rawParts.map(part => {
          if (part.type !== 'emote') return part
          const layers = part.overlays.length > 0 ? [part.emote, ...part.overlays] : [part.emote]
          return {
            type: 'emote',
            layers,
            title: part.overlays.length > 0 ? layers.map(emote => emote.name).join(' ') : part.emote.name
          }
        })
    const text = message.text.slice(mentionLength)
    const messageCheermotes = message.bits ? channelCheermotes.get(message.sourceRoomId ?? ownRoom) : undefined
    // Cheermotes are Twitch's images, which show like its emotes.
    const parts = splitTwitchMessageText(emoteParts, text, messageCheermotes ? { cheermotes: messageCheermotes, images: twitch, dark } : null)
    // A viewer can make the last emote of a message bigger with Bits.
    if (message.gigantified && parts !== null) {
      const index = parts.findLastIndex(part => part.type === 'emote')
      if (index !== -1) parts[index] = { ...parts[index], giant: true }
    }
    const nameColor = getTwitchNameColor(message.color, message.login || message.name, dark)
    const translationText = parts === null ? text : parts.filter(part => part.type === 'text').map(part => part.text).join('')
    const notice = message.notice ?? null
    let label = null
    if (notice?.type === 'announcement') label = { icon: 'bullhorn', text: t('Twitch Chat.Notices.Announcement') }
    else if (message.rewardId) {
      const reward = titles.get(message.rewardId)
      label = { icon: 'coins', text: reward ? t('Twitch Chat.Redeemed Reward', { reward }) : t('Twitch Chat.Redeemed A Reward') }
    } else if (message.highlighted) label = { icon: 'coins', text: t('Twitch Chat.Highlighted Message') }
    else if (message.first) label = { icon: 'user-plus', text: t('Twitch Chat.First Message') }
    const target = notice?.target
      ? { ...notice.target, color: getTwitchNameColor(notice.target.color, notice.target.login, dark) }
      : { login: message.login, name: message.name, color: nameColor }
    const described = notice === null || notice.type === 'announcement' ? null : describeNotice(notice, target)
    rendered = {
      message,
      parts,
      text,
      badges: message.badges.flatMap(key => messageBadges.get(key) ?? []),
      nameColor,
      action: Boolean(message.action),
      timestamp: showTimestamps ? formatMessageTime(message) : '',
      source,
      notice: described,
      label,
      // Events say what the viewer added, if anything, and announcements always do.
      showContent: notice === null || notice.type === 'announcement' || message.text !== '',
      accent: notice === null
        ? (message.first ? 'primary' : null)
        : notice.type === 'announcement' ? notice.color : notice.type === 'timeout' || notice.type === 'ban' ? 'muted' : 'primary',
      highlighted: Boolean(message.highlighted),
      // Like on Twitch, what a moderator deleted shows only when asked.
      deleted: Boolean(message.deleted),
      mention: !message.deleted && notice === null && mentionsTwitchAccount(message, login),
      replyable: !message.deleted && (notice === null || notice.type === 'announcement') && REPLYABLE_ID.test(message.id),
      translationText,
      // Only the words translate, not emotes, mentions and links, nor what the account sent itself.
      translatable: !message.deleted && !message.own && (notice === null || notice.type === 'announcement') && /\p{L}/u.test(translationText)
    }
    cache.set(message, rendered)
    return rendered
  }
}

const renderedMessages = computed(() => visibleMessages.value.map(getMessageRenderer()))

/** @type {{ key: string, promise: Promise<string>, language: string | null, failed: boolean } | null} */
let broadcasterLanguage = null
/**
 * The language of the channel's streams, which most of its chat writes in.
 * Asked only once someone translates, which most never do.
 * @param {boolean} [retryFailed] asks again after a failed request
 * @returns {Promise<string>} a language tag, or an empty string when unknown
 */
function loadBroadcasterLanguage(retryFailed = false) {
  // A replay's target is the video, whose channel only its ID identifies
  const channel = props.target.type === 'replay'
    ? (channelId.value === null ? null : { id: channelId.value })
    : { login: props.target.id }
  if (channel === null) return Promise.resolve('')

  const key = 'id' in channel ? `id:${channel.id}` : `login:${channel.login}`
  if (broadcasterLanguage?.key !== key || (retryFailed && broadcasterLanguage.failed)) {
    const entry = { key, promise: Promise.resolve(''), language: null, failed: false }
    entry.promise = fetchTwitchBroadcasterLanguage(appFetch, channel)
      .then((language) => {
        entry.language = language
        return language
      }, (error) => {
        console.warn('Could not load the language of the Twitch channel', error)
        entry.failed = true
        return ''
      })
    broadcasterLanguage = entry
  }
  return broadcasterLanguage.promise
}

/**
 * The channel's language once it has loaded. Translations don't wait for it,
 * as it only settles short messages that detection finds ambiguous.
 * @returns {string | null}
 */
function getLoadedBroadcasterLanguage() {
  loadBroadcasterLanguage()
  return broadcasterLanguage?.language ?? null
}

const {
  enabled: translationEnabled,
  automatic: autoTranslateChat,
  translations: chatTranslations,
  toggleTranslation,
  translateAutomatically,
  checkActiveRowOffer,
  offersTranslation,
} = useChatTranslation(() => isTabPresented?.value !== false, getLoadedBroadcasterLanguage)

const { activeRow, activateRow, leaveRows, blurRows } = useActiveChatRow()
const activeTranslation = computed(() => activeRow.value ? chatTranslations.get(activeRow.value.dataset.messageId) : undefined)
const activeTranslateLabel = computed(() => {
  const status = activeTranslation.value?.status
  if (status === 'loading') return t('Video.Translating Chat Message')
  return status === 'shown' ? t('Video.Show Original Chat Message') : t('Video.Translate Chat Message')
})

/** @param {string | undefined} id */
function findItem(id) {
  if (id === undefined) return undefined
  return renderedMessages.value.find(item => item.message.id === id) ??
    threadView.value?.items.find(item => item.message.id === id)
}

// The button shows once detection finds the message in another language.
checkActiveRowOffer(activeRow, id => findItem(id)?.translationText)

function translateActiveRow() {
  const item = findItem(activeRow.value?.dataset.messageId)
  if (item) toggleTranslation(item.message.id, item.translationText)
}

/**
 * The channel's own Twitch emotes, and those the account can send there. Only
 * a signed-in chat loads them: to show its own messages' emotes and the picker,
 * and for the rewards to leave out the emotes the account already has.
 * @type {import('vue').ShallowRef<import('../../../twitchChannelEmotes.js').TwitchChannelEmotes | null>}
 */
const twitchEmoteData = shallowRef(null)
const twitchEmotesFailed = ref(false)
let twitchEmoteGeneration = 0
const needsTwitchEmotes = computed(() => showTwitchEmotes.value || rewardsOpen.value)

/**
 * @param {boolean} fresh true to ask Twitch again, after the account unlocked an emote
 */
async function loadTwitchEmotes(fresh) {
  const generation = ++twitchEmoteGeneration
  const id = channelId.value
  const needed = needsTwitchEmotes.value && id !== null && account.value !== null
  // A fresh load keeps showing the emotes until it is done.
  if (!needed || !fresh) twitchEmoteData.value = null
  // Even when they don't show, the next load must not get the emotes from before the unlock.
  if (id === null || account.value === null || (!needed && !fresh)) return
  twitchEmotesFailed.value = false
  try {
    const loaded = await getTwitchChannelEmotes(id, fresh)
    if (needed && generation === twitchEmoteGeneration && !stopped) twitchEmoteData.value = loaded
  } catch (error) {
    console.warn('Could not load the Twitch emotes of the channel', error)
    if (generation === twitchEmoteGeneration && !stopped) twitchEmotesFailed.value = true
  }
}
watch([needsTwitchEmotes, channelId, () => account.value?.accessToken ?? null], () => loadTwitchEmotes(false), { immediate: true })

/** The IDs of the Twitch emotes the account can send, null until they load */
const ownedEmoteIds = computed(() => twitchEmoteData.value?.available
  ? new Set(twitchEmoteData.value.available.flatMap(group => group.emotes.map(emote => emote.id)))
  : null)

/** The names and IDs of the Twitch emotes the account can send, for the messages it sends */
const ownEmotes = computed(() => new Map((twitchEmoteData.value?.available ?? [])
  .flatMap(group => group.emotes.map(emote => [emote.name, emote.id]))))

/** The emotes the message box shows by name, which the message shows once sent */
const composerEmotes = computed(() => {
  const dark = darkTheme.value
  /** @type {Map<string, { src: string, srcset?: string }>} */
  const images = new Map()
  // Like in the messages, Twitch's emotes come before the other services'.
  if (showTwitchEmotes.value) {
    for (const [name, id] of ownEmotes.value) images.set(name, getTwitchEmoteImage(id, dark))
  }
  for (const [name, emote] of emotes.value) {
    if (!images.has(name)) images.set(name, { src: emote.src, srcset: emote.srcset })
  }
  return images
})

const showEmotePicker = ref(false)
const emotePicker = useTemplateRef('emotePicker')
const emotePickerButton = useTemplateRef('emotePickerButton')
const canPickEmotes = computed(() => account.value !== null && (showTwitchEmotes.value || emoteProviders.value.length > 0))
watch(canPickEmotes, canPick => { if (!canPick) showEmotePicker.value = false })

const THIRD_PARTY_SECTIONS = [['7tv', '7TV'], ['bttv', 'BetterTTV'], ['ffz', 'FrankerFaceZ']]
const MAX_FREQUENT_EMOTES = 16

/** The channel's emotes, the account's other Twitch emotes, then the other services' */
const emotePickerSections = computed(() => {
  const dark = darkTheme.value
  const sections = []
  const data = twitchEmoteData.value
  if (showTwitchEmotes.value && data) {
    const pickerEmote = (emote, label) => ({ id: emote.id, name: emote.name, ...getTwitchEmoteImage(emote.id, dark), ...(label ? { label } : {}) })
    const channelGroup = data.available?.find(group => group.ownerId === channelId.value)
    const channelEmotes = data.channel.map(emote => ({
      ...pickerEmote(emote, emote.usable
        ? ''
        : emote.type === 'follower'
          ? t('Emote Picker.Follower Emote', { name: emote.name })
          : t('Emote Picker.Subscriber Emote', { name: emote.name, tier: emote.tier })),
      locked: !emote.usable
    }))
    // Emotes of the channel that are neither for subscribers nor followers, such as Bits rewards
    const listed = new Set(data.channel.map(emote => emote.id))
    for (const emote of channelGroup?.emotes ?? []) {
      if (!listed.has(emote.id)) channelEmotes.push(pickerEmote(emote))
    }
    if (channelEmotes.length > 0) {
      // The emotes the account can send come before the locked ones, like on Twitch.
      const ordered = [...channelEmotes.filter(emote => !emote.locked), ...channelEmotes.filter(emote => emote.locked)]
      sections.push({ id: 'channel', title: channelGroup?.ownerName || props.target.id, emotes: ordered })
    }
    const others = (data.available ?? []).filter(group => group !== channelGroup)
    // Twitch's own emotes come after the other channels'.
    for (const group of others.toSorted((a, b) => Number(a.ownerId === null) - Number(b.ownerId === null))) {
      sections.push({
        id: `twitch-${group.ownerId ?? 'global'}`,
        title: group.ownerId === null || !group.ownerName ? 'Twitch' : group.ownerName,
        emotes: group.emotes.map(emote => pickerEmote(emote))
      })
    }
  }
  const thirdParty = [...emotes.value.values()]
  for (const [provider, title] of THIRD_PARTY_SECTIONS) {
    const list = thirdParty.filter(emote => emote.provider === provider)
      .map(emote => ({ id: emote.name, name: emote.name, src: emote.src, srcset: emote.srcset }))
    if (list.length > 0) sections.push({ id: provider, title, emotes: list })
  }
  // Like on Twitch, the emotes sent most come first, those the account can send here.
  const available = new Map()
  for (const section of sections) {
    for (const emote of section.emotes) {
      if (!emote.locked && !available.has(emote.name)) available.set(emote.name, emote)
    }
  }
  const frequent = frequentEmotes.value.flatMap(name => available.get(name) ?? []).slice(0, MAX_FREQUENT_EMOTES)
  if (frequent.length > 0) sections.unshift({ id: 'frequent', title: t('Emote Picker.Frequently Used'), emotes: frequent })
  return sections
})

async function toggleEmotePicker() {
  showEmotePicker.value = !showEmotePicker.value
  if (!showEmotePicker.value) return
  rewardsOpen.value = false
  // The picker renders on the next update.
  await nextTick()
  emotePicker.value?.focus()
}

/**
 * Escape closes the picker and returns to its button.
 * @param {KeyboardEvent} event
 */
function closeEmotePicker(event) {
  if (!showEmotePicker.value) return
  event.stopPropagation()
  // Escape in the search can cancel text that an input method composes.
  if (isComposingKey(event)) return
  event.preventDefault()
  showEmotePicker.value = false
  emotePickerButton.value?.focus()
}

/**
 * @param {{ name: string }} emote
 */
function insertEmote(emote) {
  composer.value?.insertText(emote.name, true)
}

/** Only a signed-in live chat can answer messages. */
const canReply = computed(() => account.value !== null)
/**
 * The message the next message answers
 * @type {import('vue').Ref<{ id: string, login: string, name: string, text: string, threadId: string } | null>}
 */
const replyTarget = ref(null)
watch(canReply, can => { if (!can) replyTarget.value = null })

/**
 * @param {any} message
 */
async function startReply(message) {
  replyTarget.value = {
    id: message.id,
    login: message.login,
    name: message.name,
    text: message.text.slice(message.reply ? getReplyMentionLength(message.text, message.reply) : 0),
    threadId: message.reply?.threadId ?? message.id
  }
  await nextTick()
  composer.value?.focus()
}

function cancelReply() {
  replyTarget.value = null
  composer.value?.focus()
}

/**
 * Reply threads keep their messages after the chat drops them, so a thread
 * can show its start. Each message and the message it answers is kept, the
 * newest ones only.
 * @type {Map<string, any>}
 */
const threadMessages = new Map()
const MAX_THREAD_MESSAGES = 1000
/** Counts the changes to the open thread, which the map doesn't report */
const threadVersion = ref(0)
/** @type {import('vue').Ref<string | null>} */
const openThreadId = ref(null)
const threadTitleId = useId()
const threadScrollport = useTemplateRef('threadScrollport')
const threadContent = useTemplateRef('threadContent')
const threadBackButton = useTemplateRef('threadBackButton')

/**
 * @param {any} message
 */
function keepThreadMessage(message) {
  threadMessages.delete(message.id)
  threadMessages.set(message.id, message)
  if (threadMessages.size > MAX_THREAD_MESSAGES) threadMessages.delete(threadMessages.keys().next().value)
}

/**
 * @param {any} message a new live message
 */
function trackThread(message) {
  if (!message.reply) return
  if (!threadMessages.has(message.reply.id)) {
    const parent = liveChatList.pending.findLast(candidate => candidate.id === message.reply.id) ??
      messages.value.findLast(candidate => candidate.id === message.reply.id)
    if (parent) keepThreadMessage(parent)
  }
  keepThreadMessage(message)
  if (message.reply.threadId === openThreadId.value) threadVersion.value++
}

/** The open thread's start, as far as it is known, and its replies in order */
const threadView = computed(() => {
  const id = openThreadId.value
  if (id === null) return null
  // eslint-disable-next-line no-unused-expressions
  threadVersion.value
  const replies = [...threadMessages.values()]
    .filter(message => message.reply?.threadId === id)
    .sort((a, b) => a.timestamp - b.timestamp)
  let start = threadMessages.get(id) ?? messages.value.find(message => message.id === id)
  // The replies to the start tell what it said, without its emotes and badges, unless it is of a blocked account.
  const answer = start ? undefined : replies.find(message => message.reply.id === id && !message.reply.hidden)
  if (answer) {
    start = {
      id,
      login: answer.reply.login,
      name: answer.reply.name,
      text: answer.reply.text,
      ...(answer.reply.deleted ? { deleted: true } : {}),
      color: '',
      // Twitch doesn't tell when it was sent.
      timestamp: null,
      emotes: [],
      badges: []
    }
  }
  const render = getMessageRenderer()
  return {
    id,
    missingStart: !start,
    items: (start ? [start, ...replies] : replies).map(render)
  }
})

/**
 * @param {any} message a reply
 */
async function openThread(message) {
  const id = message.reply?.threadId
  if (!id) return
  rewardsOpen.value = false
  showEmotePicker.value = false
  userCard.value = null
  openThreadId.value = id
  // Twitch's own thread view answers in the thread.
  if (canReply.value && replyTarget.value?.threadId !== id) {
    const start = threadView.value.items.find(item => item.replyable)?.message
    if (start) startReply(start)
  }
  await nextTick()
  if (threadScrollport.value) scrollOverlayToEnd(threadScrollport.value, threadContent.value)
  if (!canReply.value) threadBackButton.value?.focus()
}

/**
 * @param {KeyboardEvent} [event]
 */
async function closeThread(event) {
  const id = openThreadId.value
  if (id === null) return
  event?.stopPropagation()
  event?.preventDefault()
  openThreadId.value = null
  // Leaving the thread leaves its replies, like on Twitch.
  if (replyTarget.value?.threadId === id) replyTarget.value = null
  if (document.activeElement === composer.value?.editor) return
  // The messages show again where they were.
  await nextTick()
  scrollport.value?.focus()
}

/**
 * The viewer whose card shows, which a click on their name opens
 * @type {import('vue').Ref<{ login: string, name: string, color: string } | null>}
 */
const userCard = ref(null)
const userCardPanel = useTemplateRef('userCardPanel')
/** @type {HTMLElement | null} what opened the card, which gets the focus back */
let userCardOpener = null

/** Their messages that the chat still has, oldest first */
const userCardMessages = computed(() => {
  const login = userCard.value?.login
  if (!login) return []
  threadVersion.value // eslint-disable-line no-unused-expressions
  const seen = new Set()
  const list = []
  for (const message of [...threadMessages.values(), ...visibleMessages.value]) {
    if (message.login !== login || seen.has(message.id)) continue
    seen.add(message.id)
    list.push(message)
  }
  const time = message => message.timestamp ?? message.offset ?? 0
  return list.sort((a, b) => time(a) - time(b)).slice(-50)
})
const userCardItems = computed(() => userCardMessages.value.map(getMessageRenderer()))

/**
 * @param {{ login: string, name: string, color: string }} user
 * @param {HTMLElement} [opener]
 */
async function openUserCard(user, opener) {
  rewardsOpen.value = false
  showEmotePicker.value = false
  // A card opened from another card returns to what opened the first.
  if (userCard.value === null) userCardOpener = opener ?? null
  userCard.value = { login: user.login, name: user.name, color: user.color }
  await nextTick()
  userCardPanel.value?.focus()
}

// The media page opens the cards of the channels its stream streams together with.
defineExpose({ openUser: openUserCard })

async function closeUserCard() {
  userCard.value = null
  await nextTick()
  const opener = userCardOpener
  userCardOpener = null
  if (opener?.isConnected) opener.focus()
  else if (threadView.value) threadScrollport.value?.focus()
  else scrollport.value?.focus()
}

/**
 * @param {{ login: string, name: string }} user
 */
function mentionUser(user) {
  userCardOpener = null
  userCard.value = null
  composer.value?.insertText(getMentionHandle(user), true)
  composer.value?.focus()
}

// A wider chat wraps fewer lines, which shortens the thread's scroll range.
useScrollClamp(threadScrollport, threadContent)

// New replies show at the end of the open thread while it is scrolled there.
watch(() => threadView.value?.items.length, async () => {
  const viewport = threadScrollport.value
  if (!viewport) return
  const atEnd = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 1
  await nextTick()
  if (atEnd) scrollOverlayToEnd(viewport, threadContent.value)
})

// Like on Twitch, typing @ suggests the people in the chat.
const suggestionsId = useId()
const suggestionsAnchor = `--twitch-mention-suggestions-${suggestionsId.replaceAll(/[^\w-]/g, '')}`
const suggestionList = useTemplateRef('suggestionList')
const draftText = ref('')

// The user's own messages can be translated into the stream's language before they're sent.
const translateOutgoing = ref(false)
const outgoingLanguage = ref('')
/** @type {import('vue').ShallowRef<{ source: string, language: string, text: string } | null>} */
const outgoingPreview = shallowRef(null)
const outgoingLoading = ref(false)
const outgoingError = ref('')
let outgoingGeneration = 0
/** @type {ReturnType<typeof setTimeout> | null} */
let outgoingTimer = null
let broadcasterLanguageRequested = false
let sendingTranslation = false
/**
 * Set while the message box holds a translation the user edits, which is sent as it is.
 * @type {import('vue').ShallowRef<EditedTranslation | null>}
 */
const editedTranslation = shallowRef(null)
const OUTGOING_PREVIEW_DELAY_MS = 400
const translationService = computed(() => store.getters.getTranslationService)

const outgoingLanguages = computed(() => {
  const names = new Intl.DisplayNames([locale.value, 'en'], { type: 'language' })
  const collator = new Intl.Collator(locale.value)
  return MODEL_LANGUAGES.map(code => ({ code, name: names.of(code) ?? code }))
    .sort((a, b) => collator.compare(a.name, b.name))
})
const outgoingLanguageValues = computed(() => outgoingLanguages.value.map(({ code }) => code))
const outgoingLanguageNames = computed(() => outgoingLanguages.value.map(({ name }) => name))

async function toggleOutgoingTranslation() {
  translateOutgoing.value = !translateOutgoing.value
  composer.value?.focus()
  if (!translateOutgoing.value || broadcasterLanguageRequested) return

  broadcasterLanguageRequested = true
  const language = toModelLanguage(await loadBroadcasterLanguage(true))
  if (outgoingLanguage.value === '') {
    outgoingLanguage.value = MODEL_LANGUAGES.includes(language) ? language : 'en'
  }
}

/**
 * @param {string} text
 * @param {'youtube' | 'device'} [service] the selected one by default
 * @param {boolean} [automatic] whether the user didn't ask for it, such as a preview while typing
 */
async function translateOutgoingText(text, service, automatic = false) {
  const { translateOwnChatMessage } = await import('../../helpers/translation/index')
  return toChatMessage(await translateOwnChatMessage(text, outgoingLanguage.value, {
    sourceLanguage: normalizeYouTubeCaptionLanguageCode(locale.value),
    protectedWords: composerEmotes.value,
    service,
    automatic,
  }))
}

/** A translation the user saw, which they can edit in the message box before sending it. */
const canEditTranslation = computed(() => {
  const preview = outgoingPreview.value
  return !outgoingLoading.value && outgoingError.value === '' && editedTranslation.value === null && !!preview?.text &&
    preview.source === getTranslatableDraft() && preview.language === outgoingLanguage.value
})

function editOutgoingTranslation() {
  const preview = outgoingPreview.value
  if (!canEditTranslation.value || preview === null) return
  editedTranslation.value = { source: preview.source, language: preview.language }
  outgoingPreview.value = null
  composer.value?.replaceText(0, draft.length, preview.text)
  updateCaret()
}

/**
 * An edited translation is in the old language, so another one brings back what the user typed.
 * @param {string} language
 */
function changeOutgoingLanguage(language) {
  const edited = editedTranslation.value
  if (edited !== null && edited.language !== language) {
    editedTranslation.value = null
    composer.value?.replaceText(0, draft.length, edited.source)
    updateCaret()
  }
  outgoingLanguage.value = language
}

/** Commands, such as `/me`, are sent as typed. */
function getTranslatableDraft() {
  const typed = toChatMessage(draftText.value)
  return translateOutgoing.value && outgoingLanguage.value !== '' && typed !== '' && !typed.startsWith('/') ? typed : ''
}

function scheduleOutgoingPreview() {
  if (outgoingTimer !== null) clearTimeout(outgoingTimer)
  outgoingTimer = null
  const generation = ++outgoingGeneration
  outgoingError.value = ''
  const edited = editedTranslation.value
  if (edited !== null) {
    // Emptying the message box, or undoing the edit back to what the user typed, translates again.
    const text = toChatMessage(draftText.value)
    if (text !== '' && text !== edited.source) {
      outgoingLoading.value = false
      return
    }
    editedTranslation.value = null
  }
  const typed = getTranslatableDraft()
  const preview = outgoingPreview.value
  if (typed === '' || (preview?.source === typed && preview.language === outgoingLanguage.value)) {
    if (typed === '') outgoingPreview.value = null
    outgoingLoading.value = false
    return
  }
  // Only the device previews while typing. YouTube's service gets a message
  // once the user sends it, which shows its translation before it is sent.
  if (store.getters.getTranslationService !== 'device') {
    outgoingPreview.value = null
    outgoingLoading.value = false
    return
  }

  outgoingLoading.value = true
  outgoingTimer = setTimeout(async () => {
    outgoingTimer = null
    const language = outgoingLanguage.value
    try {
      // The preview stays on the device, even if the setting changes before it runs.
      // Previews ask for each download once a session, while Send asks again.
      const text = await translateOutgoingText(typed, 'device', true)
      if (generation === outgoingGeneration) outgoingPreview.value = { source: typed, language, text }
    } catch (error) {
      if (generation === outgoingGeneration) {
        outgoingPreview.value = null
        if (!(error instanceof TranslationDownloadNotConfirmedError)) {
          outgoingError.value = t('Twitch Chat.Translation Failed', { error: error instanceof Error ? error.message : String(error) })
        }
      }
    } finally {
      if (generation === outgoingGeneration) outgoingLoading.value = false
    }
  }, OUTGOING_PREVIEW_DELAY_MS)
}

watch([draftText, translateOutgoing, outgoingLanguage], scheduleOutgoingPreview)
onBeforeUnmount(() => {
  if (outgoingTimer !== null) clearTimeout(outgoingTimer)
  outgoingGeneration++
})

/**
 * Sends what the message box holds, translated when the user translates their messages.
 * @param {string} text
 */
async function sendComposerMessage(text) {
  const typed = toChatMessage(text)
  // An edited translation is sent as the user left it, even when it starts like a command.
  const edited = editedTranslation.value
  if (translateOutgoing.value && edited !== null && typed !== '' && typed !== edited.source) {
    sendMessage(typed, false, replyTarget.value, edited.source, edited)
    return
  }
  if (!translateOutgoing.value || typed === '' || typed.startsWith('/')) {
    sendMessage(text)
    return
  }
  // Nothing is sent untranslated while the stream's language is still loading.
  if (sendingTranslation || outgoingLanguage.value === '') return

  // Only a translation the user saw is sent: without one for this text, Send
  // shows it first, and sends it when pressed again.
  const language = outgoingLanguage.value
  const preview = outgoingPreview.value
  if (preview?.source === typed && preview.language === language) {
    if (preview.text !== '') sendMessage(preview.text, false, replyTarget.value, typed)
    return
  }

  if (outgoingTimer !== null) clearTimeout(outgoingTimer)
  outgoingTimer = null
  const generation = ++outgoingGeneration
  // The service that the translate bar showed when the user pressed Send
  const service = translationService.value
  sendingTranslation = true
  outgoingLoading.value = true
  outgoingError.value = ''
  try {
    const text = await translateOutgoingText(typed, service)
    if (generation === outgoingGeneration) outgoingPreview.value = { source: typed, language, text }
  } catch (error) {
    if (generation === outgoingGeneration) {
      outgoingPreview.value = null
      // A download the user declined needs no message.
      if (!(error instanceof TranslationDownloadNotConfirmedError)) {
        outgoingError.value = t('Twitch Chat.Translation Failed', { error: error instanceof Error ? error.message : String(error) })
      }
    }
  } finally {
    sendingTranslation = false
    if (generation === outgoingGeneration) outgoingLoading.value = false
  }
}
const caret = ref(0)
const composerFocused = ref(false)
const dismissedQueryStart = ref(-1)
const activeSuggestion = ref(0)
const MAX_SUGGESTIONS = 6
/**
 * Who Twitch says is in the chat, and who left it since they last wrote.
 * Busy chats change them often, so only the version is reactive.
 */
let chatPresent = new Set()
const chatLeft = new Set()
const presenceVersion = ref(0)

/**
 * What is being typed that the suggestions complete: a mention after @, an
 * emote after :, or a command at the start of the message.
 * @type {import('vue').ComputedRef<{ kind: 'mention' | 'emote' | 'command', start: number, query: string } | null>}
 */
const completionQuery = computed(() => {
  const before = draftText.value.slice(0, caret.value)
  const mention = /(?:^|\s)@(\w{0,25})$/.exec(before)
  const emote = mention ? null : /(?:^|\s):([^\s:]{2,})$/.exec(before)
  const command = mention || emote ? null : /^\/(\w*)$/.exec(before)
  const match = mention ?? emote ?? command
  if (!match) return null
  const start = caret.value - match[1].length - 1
  if (start === dismissedQueryStart.value) return null
  return { kind: mention ? 'mention' : emote ? 'emote' : 'command', start, query: match[1].toLowerCase() }
})

/** The commands the app runs or Twitch still takes in chat */
const COMMANDS = computed(() => [
  { name: '/me', description: t('Twitch Chat.Commands.Me') },
  { name: '/color', description: t('Twitch Chat.Commands.Color') }
])

/** Counts the emotes the user sends, which the suggestions and the picker show first */
const frequentEmotesVersion = ref(0)
/**
 * Other windows record the emotes they send too.
 * @param {StorageEvent} event
 */
function handleStorage(event) {
  if (event.key === FREQUENT_EMOTES_KEY || event.key === null) frequentEmotesVersion.value++
}
window.addEventListener('storage', handleStorage)
const frequentEmotes = computed(() => {
  frequentEmotesVersion.value // eslint-disable-line no-unused-expressions
  return getFrequentTwitchEmotes()
})

/** @param {string} query */
function suggestMentions(query) {
  const own = accountLogin.value
  presenceVersion.value // eslint-disable-line no-unused-expressions
  /** @type {Map<string, { key: string, login: string, name: string, color: string }>} */
  const chatters = new Map()
  /** @param {string} login @param {string} name @param {string} color */
  const add = (login, name, color) => chatters.set(login, { key: login, login, name, color: getTwitchNameColor(color, login, darkTheme.value) })
  // The latest chatters first, unless they left
  for (let index = messages.value.length - 1; index >= 0; index--) {
    const { login, name, color } = messages.value[index]
    if (login && login !== own && !chatters.has(login) && !chatLeft.has(login)) add(login, name, color)
  }
  // Then the streamer and the others in the chat, who may not have written yet
  const streamer = props.target.id
  if (streamer !== own && !chatters.has(streamer) && !chatLeft.has(streamer)) add(streamer, props.channelName || streamer, '')
  for (const login of [...chatPresent].filter(login => login.includes(query) && !chatters.has(login)).sort()) {
    if (login !== own && !blockedUsers.has(login)) add(login, login, '')
  }
  const matches = [...chatters.values()].filter(({ login, name }) => login.includes(query) || name.toLowerCase().includes(query))
  const startsWith = ({ login, name }) => login.startsWith(query) || name.toLowerCase().startsWith(query)
  return [...matches.filter(startsWith), ...matches.filter(chatter => !startsWith(chatter))]
}

/** @param {string} query */
function suggestEmotes(query) {
  const frequent = new Map(frequentEmotes.value.map((name, index) => [name, index]))
  /** @param {string} name 0 for the emote typed, 1 for those that start with it, 2 for the rest */
  const closeness = name => {
    const lower = name.toLowerCase()
    return lower === query ? 0 : lower.startsWith(query) ? 1 : 2
  }
  // Like 7TV's and FrankerFaceZ's, the closest emotes come first, the most sent and the shortest of them first.
  return [...composerEmotes.value]
    .filter(([name]) => name.toLowerCase().includes(query))
    .map(([name, image]) => ({ name, image, closeness: closeness(name), rank: frequent.get(name) ?? Infinity }))
    .sort((a, b) => a.closeness - b.closeness || a.rank - b.rank || a.name.length - b.name.length)
    .slice(0, MAX_SUGGESTIONS)
    .map(({ name, image }) => ({ key: name, name, src: image.src, srcset: image.srcset }))
}

const suggestions = computed(() => {
  const completion = completionQuery.value
  if (completion === null || !composerFocused.value) return []
  const { kind, query } = completion
  const list = kind === 'mention'
    ? suggestMentions(query)
    : kind === 'emote'
      ? suggestEmotes(query)
      : COMMANDS.value.filter(command => command.name.slice(1).startsWith(query)).map(command => ({ key: command.name, ...command }))
  return list.slice(0, MAX_SUGGESTIONS)
})
const suggestionsLabel = computed(() => {
  const kind = completionQuery.value?.kind
  return kind === 'emote' ? t('Twitch Chat.Emote Suggestions') : kind === 'command' ? t('Twitch Chat.Command Suggestions') : t('Twitch Chat.Mention Suggestions')
})
let suggestionQuery
// New chat messages reorder the suggestions without moving the selection off its
// entry, while typing starts again at the best match.
watch(suggestions, (list, previous) => {
  const query = completionQuery.value?.query
  const key = query === suggestionQuery ? previous?.[activeSuggestion.value]?.key : undefined
  suggestionQuery = query
  activeSuggestion.value = Math.max(list.findIndex(suggestion => suggestion.key === key), 0)
})
// The suggestions float over the chat instead of pushing it up.
watch(suggestionList, list => {
  if (list?.popover && !list.matches(':popover-open')) list.showPopover()
}, { flush: 'post' })

function updateCaret() {
  if (composer.value) caret.value = composer.value.getCaret()
}

/**
 * Localized names, such as in Japanese, don't mention anyone, so their logins do.
 * @param {{ login: string, name: string }} chatter
 */
function getMentionHandle({ login, name }) {
  return `@${name.toLowerCase() === login ? name : login}`
}

/**
 * @param {any} suggestion
 */
function insertSuggestion(suggestion) {
  const completion = completionQuery.value
  if (!composer.value || !completion) return
  const insertion = completion.kind === 'mention'
    ? getMentionHandle(suggestion)
    : suggestion.name
  composer.value.replaceText(completion.start, caret.value, `${insertion} `)
  updateCaret()
}

/**
 * The messages sent in this chat, newest last, which the arrow keys bring back.
 * An edited translation comes back as the user edited it.
 * @type {{ text: string, edit: EditedTranslation | null }[]}
 */
const sentMessages = []
const MAX_SENT_MESSAGES = 50
/** Which of them the message box shows, counted from the newest, -1 for none */
let sentIndex = -1

/**
 * @param {string} text
 * @param {EditedTranslation | null} [edit] the translation it is an edit of
 */
function rememberSent(text, edit = null) {
  if (sentMessages.at(-1)?.text !== text) sentMessages.push({ text, edit })
  if (sentMessages.length > MAX_SENT_MESSAGES) sentMessages.shift()
  sentIndex = -1
}

/**
 * Like in Chatterino, the arrow keys bring back the messages sent before,
 * while the message box is empty or shows one of them.
 * @param {1 | -1} step 1 for an older message
 * @returns {boolean} whether it brought one back
 */
function recallSent(step) {
  const showing = sentIndex === -1 ? '' : sentMessages.at(-1 - sentIndex)?.text
  if (sentMessages.length === 0 || draft !== showing) return false
  const next = Math.min(Math.max(sentIndex + step, -1), sentMessages.length - 1)
  if (next === sentIndex) return step === 1
  sentIndex = next
  const entry = next === -1 ? undefined : sentMessages.at(-1 - next)
  const text = entry?.text ?? ''
  // Sending it again sends the edit, not a new translation of what the user typed.
  editedTranslation.value = entry?.edit ?? null
  composer.value?.replaceText(0, draft.length, text)
  updateCaret()
  return true
}

/** The message box counts down the last characters a message has room for. */
const charactersLeft = computed(() => MAX_MESSAGE_LENGTH - draftText.value.length)
const COUNTDOWN_FROM = 50

/**
 * @param {KeyboardEvent} event
 */
function handleComposerKeydown(event) {
  if (isComposingKey(event)) return
  const count = suggestions.value.length
  if (count > 0) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      activeSuggestion.value = (activeSuggestion.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
    } else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
      insertSuggestion(suggestions.value[activeSuggestion.value])
    } else if (event.key === 'Escape') {
      event.stopPropagation()
      dismissedQueryStart.value = completionQuery.value.start
    } else {
      return
    }
    event.preventDefault()
    return
  }
  if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
    if (recallSent(event.key === 'ArrowUp' ? 1 : -1)) event.preventDefault()
    return
  }
  // The message box wraps long messages, but chat messages have no line breaks, so Enter sends.
  if (event.key === 'Enter') {
    event.preventDefault()
    sendComposerMessage(draft)
    return
  }
  // Escape leaves the thread or the reply before it closes the chat or leaves fullscreen.
  if (event.key !== 'Escape') return
  if (userCard.value !== null) {
    event.stopPropagation()
    event.preventDefault()
    closeUserCard()
  } else if (openThreadId.value !== null) {
    closeThread(event)
  } else if (replyTarget.value !== null) {
    event.stopPropagation()
    event.preventDefault()
    replyTarget.value = null
  }
}

function formatMessageTime(message) {
  if (props.target.type === 'replay') return message.offset == null ? '' : formatDurationAsTimestamp(Math.max(0, message.offset - props.timeOffset))
  return message.timestamp == null ? '' : formatTime(message.timestamp, locale.value, timeFormat.value, { timeStyle: 'short' })
}

function addMessages(incoming) {
  if (incoming.length === 0) return
  let added = incoming
  if (props.target.type === 'replay') {
    const seen = new Set(messages.value.map(message => message.id))
    added = incoming.filter(message => {
      if (seen.has(message.id)) return false
      seen.add(message.id)
      return true
    })
  }
  const limit = props.target.type === 'replay' ? MAX_REPLAY_BUFFER_MESSAGES : liveChatList.limit
  const total = messages.value.length + added.length
  const removeCount = total > limit ? total - limit : 0
  const combined = [...messages.value, ...added]
  const update = () => { messages.value = removeCount > 0 ? combined.slice(-limit) : combined }
  // A replay renders only the messages the player reached, so its rows don't match the list.
  if (props.target.type === 'live') liveChatList.keepScrollAnchor(removeCount, update)
  else update()
}

function handleVisibilityChange() {
  if (rewardsRefreshSkipped && rewardsOpen.value) refreshRewards()
  if (sharedChatRefreshSkipped && !isAppHidden()) loadSharedChat()
}

// Busy channels send many messages per second; coalesce bursts into paced batches
// while keeping quiet chats and the user's own messages next-frame instant.
function queueLiveMessage(message) {
  if (recentMessageIds.has(message.id) || recentMessageIds.has(message.sourceId)) return
  trackThread(message)
  liveChatList.queue(message, Boolean(message.own))
}

let recentMessagesGeneration = 0
/**
 * The messages moderators removed while the recent messages load
 * @type {import('./twitchChat').TwitchChatRemoval[] | null}
 */
let removalsWhileLoadingRecent = null
/** The recent messages, which can still arrive live once they show */
let recentMessageIds = new Set()

/** Like on Twitch, signed-in viewers see what was said before the chat opened. */
async function loadRecentMessages() {
  const generation = ++recentMessagesGeneration
  const signedIn = account.value
  if (!signedIn) return
  const removals = []
  removalsWhileLoadingRecent = removals
  try {
    let recent = await withTwitchAccount(current => fetchTwitchRecentMessages(appFetch, current.accessToken, props.target.id), signedIn)
    if (generation !== recentMessagesGeneration || stopped) return
    recent = recent.flatMap(message => withoutBlocked(message, blockedUsers) ?? [])
    for (const removal of removals) recent = recent.map(getRemovalMark(removal))
    recentMessageIds = new Set(recent.map(message => message.id))
    // The chat may have received some of them already, so they merge in time order.
    // A shared chat's recent messages are the originals, which the live copies name.
    const known = new Set([...messages.value, ...liveChatList.pending].flatMap(message => message.sourceId ? [message.id, message.sourceId] : [message.id]))
    const earlier = recent.filter(message => !known.has(message.id))
    if (earlier.length === 0) return
    const merged = [...earlier, ...messages.value, ...liveChatList.pending].sort((a, b) => a.timestamp - b.timestamp)
    liveChatList.pending = []
    messages.value = merged.slice(-liveChatList.limit)
    for (const message of earlier) trackThread(message)
  } catch (error) {
    if (generation === recentMessagesGeneration && !stopped) console.warn('Could not load the recent messages of the Twitch chat', error)
  } finally {
    if (removalsWhileLoadingRecent === removals) removalsWhileLoadingRecent = null
  }
}

function trimLiveMessagesToLiveEdge() {
  if (props.target.type === 'live' && messages.value.length > MAX_LIVE_CHAT_ROWS) {
    messages.value = messages.value.slice(-MAX_LIVE_CHAT_ROWS)
  }
}

function scrollToBottom() {
  const viewport = scrollport.value
  if (!viewport) return
  liveChatList.returnToLiveEdge()
  scrollOverlayToEnd(viewport, commentList.value)
}

/** @returns {OutgoingMessage | null} the message that was on its way */
function settlePendingMessage() {
  const text = pendingMessage
  pendingMessage = null
  if (pendingTimer !== null) clearTimeout(pendingTimer)
  pendingTimer = null
  return text
}

/**
 * Like on Twitch, the messages moderators delete, and those of the users they
 * ban or time out, say so in place of what they said. Clearing the chat
 * removes all of its messages.
 * @param {import('./twitchChat').TwitchChatRemoval} removal
 */
/**
 * @param {import('./twitchChat').TwitchChatRemoval & { type: 'message' | 'user' }} removal
 * @returns {(message: any) => any} the message, or a copy that says what was removed
 */
function getRemovalMark(removal) {
  const removed = removal.type === 'message'
    ? message => message.id === removal.id
    : message => message.login === removal.login
  // The replies to a removed message leave out what it said, too.
  return message => {
    let next = message.deleted || !removed(message) ? message : { ...message, deleted: true }
    if (message.reply && !message.reply.deleted && removed(message.reply)) next = { ...next, reply: { ...message.reply, deleted: true } }
    return next
  }
}

function removeMessages(removal) {
  if (removal.type === 'all') {
    messages.value = []
    liveChatList.clear()
    // The recent messages on their way are from before the clear.
    recentMessagesGeneration++
    threadMessages.clear()
    openThreadId.value = null
    replyTarget.value = null
    chatCleared.value = true
    return
  }
  // The recent messages on their way can include the removed ones.
  removalsWhileLoadingRecent?.push(removal)
  const mark = getRemovalMark(removal)
  const marked = messages.value.map(mark)
  if (marked.some((message, index) => message !== messages.value[index])) messages.value = marked
  liveChatList.pending = liveChatList.pending.map(mark)
  let threadChanged = false
  for (const [id, message] of threadMessages) {
    const next = mark(message)
    if (next === message) continue
    threadMessages.set(id, next)
    threadChanged = true
  }
  if (threadChanged) threadVersion.value++
}

/**
 * The accounts the signed-in account blocked, whose messages don't show
 * @type {Set<string>}
 */
let blockedUsers = new Set()
let blockedUsersGeneration = 0

async function loadBlockedUsers() {
  const generation = ++blockedUsersGeneration
  const signedIn = account.value
  if (!signedIn) {
    blockedUsers = new Set()
    return
  }
  try {
    const blocked = await withTwitchAccount(current => fetchTwitchBlockedUsers(appFetch, current.accessToken), signedIn)
    if (generation !== blockedUsersGeneration || stopped) return
    blockedUsers = blocked
    if (blocked.size === 0) return
    // The messages that arrived meanwhile go too, and what they quote of the blocked accounts.
    const hide = list => list.flatMap(message => withoutBlocked(message, blocked) ?? [])
    const shown = hide(messages.value)
    if (shown.length !== messages.value.length || shown.some((message, index) => message !== messages.value[index])) messages.value = shown
    liveChatList.pending = hide(liveChatList.pending)
    let threadChanged = false
    for (const [id, message] of threadMessages) {
      const next = withoutBlocked(message, blocked)
      if (next === message) continue
      if (next === null) threadMessages.delete(id)
      else threadMessages.set(id, next)
      threadChanged = true
    }
    if (threadChanged) threadVersion.value++
  } catch (error) {
    if (generation === blockedUsersGeneration && !stopped) console.warn('Could not load the blocked Twitch users', error)
  }
}

/**
 * Like on Twitch, the messages of blocked accounts don't show, nor what
 * the replies to them quote.
 * @param {any} message
 * @param {Set<string>} blocked
 * @returns {any} the message, a copy without the quote, or null when it doesn't show
 */
function withoutBlocked(message, blocked) {
  if (blocked.has(message.login)) return null
  if (!message.reply || message.reply.hidden || !blocked.has(message.reply.login)) return message
  return { ...message, reply: { ...message.reply, text: '', hidden: true } }
}

/**
 * The gifts of many subscriptions at once, whose single gifts follow, which
 * the notice of the whole gift already counts
 */
const communityGifts = new Set()

/**
 * @param {any} notice
 */
function showsNotice(notice) {
  if (blockedUsers.has(notice.login)) return false
  const event = notice.notice
  if (event.type === 'submysterygift' && event.giftId) {
    communityGifts.add(event.giftId)
    if (communityGifts.size > 100) communityGifts.delete(communityGifts.values().next().value)
  }
  if (event.type === 'subgift' && communityGifts.has(event.giftId)) return false
  // Events the app doesn't name show in Twitch's words, if it has any.
  return event.type !== 'other' || event.system !== '' || notice.text !== ''
}

/**
 * Like Chatterino, the chat says whom moderators timed out or banned.
 * @param {import('./twitchChat').TwitchChatRemoval & { type: 'user' }} removal
 */
function getModerationNotice(removal) {
  const last = liveChatList.pending.findLast(message => message.login === removal.login) ??
    messages.value.findLast(message => message.login === removal.login)
  return {
    id: `moderation-${removal.login}-${removal.timestamp}`,
    // It is about the user, not by them, so removing their messages leaves it.
    login: '',
    name: '',
    text: '',
    color: '',
    timestamp: removal.timestamp,
    emotes: [],
    badges: [],
    notice: {
      type: removal.duration === null ? 'ban' : 'timeout',
      duration: removal.duration,
      target: {
        login: removal.login,
        name: last?.name || removal.login,
        color: last?.color ?? ''
      }
    }
  }
}

function reconnect() {
  const previous = socket
  socket = null
  previous?.close()
  connect()
}

function connect() {
  if (stopped || socket) return
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  const connection = new WebSocket('wss://irc-ws.chat.twitch.tv:443')
  socket = connection
  // Signed out, chat is read anonymously.
  const signedIn = account.value
  joined.value = false
  // A message on its way over the previous connection is not sent again, as it may have arrived.
  if (settlePendingMessage() !== null) chatNotice.value = t('Twitch Account.Message Unconfirmed')
  // It stays in the message box.
  queuedMessage = null
  confirmedIds = new Set()
  // The new connection hears again who is in the chat. Those who left stay
  // left until they join or write again, as their messages still show.
  chatPresent = new Set()
  presenceVersion.value++
  // ROOMSTATE has no verified-accounts flag, so each connection asks for it.
  loadVerifiedOnly()
  connection.addEventListener('open', () => {
    if (signedIn) {
      connection.send('CAP REQ :twitch.tv/tags twitch.tv/commands twitch.tv/membership\r\n')
      connection.send(`PASS oauth:${signedIn.accessToken}\r\n`)
      connection.send(`NICK ${signedIn.login}\r\n`)
    } else {
      // The commands tell which messages moderators removed.
      connection.send('CAP REQ :twitch.tv/tags twitch.tv/commands\r\n')
      connection.send(`NICK justinfan${Math.floor(Math.random() * 90000 + 10000)}\r\n`)
    }
    connection.send(`JOIN #${props.target.id}\r\n`)
    errorMessage.value = ''
  })
  connection.addEventListener('message', event => {
    let presenceChanged = false
    for (const line of event.data.split('\r\n')) {
      if (line.startsWith('PING ')) connection.send(`PONG ${line.slice(5)}\r\n`)
      const message = parseTwitchIrcMessage(line)
      if (channelId.value === null) {
        const roomId = parseTwitchRoomId(line)
        if (roomId !== null) channelId.value = roomId
      }
      const roomState = message ? null : parseTwitchRoomState(line)
      if (roomState !== null) {
        if (socket === connection) chatModes.value = { ...chatModes.value, ...roomState }
        continue
      }
      if (message) {
        const shown = withoutBlocked(message, blockedUsers)
        if (shown === null) continue
        queueLiveMessage(shown)
        noteSharedChatMessage(shown)
        loadCheermotesFor(shown)
        // Writing shows they are back.
        presenceChanged = chatLeft.delete(message.login) || presenceChanged
        continue
      }
      const notice = parseTwitchUserNotice(line)
      if (notice !== null) {
        if (socket === connection && showsNotice(notice)) {
          queueLiveMessage(notice)
          noteSharedChatMessage(notice)
        }
        continue
      }
      const removal = parseTwitchChatRemoval(line)
      if (removal !== null) {
        if (socket === connection) {
          removeMessages(removal)
          if (removal.type === 'user') queueLiveMessage(getModerationNotice(removal))
        }
        continue
      }
      if (!signedIn || socket !== connection) continue
      const membership = parseTwitchMembership(line)
      if (membership === null) {
        handleChatCommand(parseTwitchIrcCommand(line), signedIn)
        continue
      }
      for (const login of membership.logins) {
        if (membership.left) {
          chatPresent.delete(login)
          chatLeft.add(login)
        } else {
          chatPresent.add(login)
          chatLeft.delete(login)
        }
      }
      presenceChanged = true
    }
    // Twitch sends who joins and leaves in batches, which update the suggestions once each.
    if (presenceChanged && socket === connection) presenceVersion.value++
  })
  connection.addEventListener('close', () => {
    if (socket !== connection) return
    socket = null
    joined.value = false
    if (!stopped) retryTimer = setTimeout(connect, 5000)
  })
  connection.addEventListener('error', () => {
    errorMessage.value = t('Video["Live Chat is unavailable for this stream. It may have been disabled by the uploader."]')
  })
}

/**
 * @param {ReturnType<typeof parseTwitchIrcCommand>} command
 * @param {import('../../helpers/twitchAccount').TwitchAccount} signedIn
 */
function handleChatCommand(command, signedIn) {
  if (command === null) return
  if (command.command === 'USERSTATE') {
    // Twitch sends one when the user joins, and confirms each message they
    // send with one that has the message's ID, without sending it back.
    joined.value = true
    if (/^#[\da-f]{6}$/i.test(command.tags.color ?? '')) ownColor = command.tags.color
    const id = command.tags.id
    if (!id || confirmedIds.has(id)) return
    confirmedIds.add(id)
    const sent = settlePendingMessage()
    if (sent !== null) {
      queueLiveMessage({
        id,
        login: signedIn.login,
        name: command.tags['display-name'] || signedIn.name,
        text: sent.text,
        ...(sent.action ? { action: true } : {}),
        ...(sent.reply ? { reply: sent.reply } : {}),
        color: ownColor,
        timestamp: Date.now(),
        badges: parseTwitchBadgesTag(command.tags.badges),
        own: true
      })
    }
    sendQueuedMessage()
    return
  }
  if (command.channel === '*') {
    // Twitch no longer accepts the sign-in, so chat reconnects without it.
    if (/authentication failed|improperly formatted auth/i.test(command.text)) handleEndedTwitchSignIn(signedIn)
    return
  }
  // Twitch refused a message, for example in a followers-only chat, or a
  // command it no longer takes in chat.
  const noticeId = command.tags['msg-id'] ?? ''
  const notice = parseTwitchChatNotice(noticeId, command.text)
  // The chat's modes show the new mode already.
  if (notice.type === 'modeChange') return
  chatNotice.value = describeChatNotice(notice, command)
  if (noticeId.startsWith('msg_') || noticeId === 'unrecognized_cmd') {
    settlePendingMessage()
    // Sending it would hide the reason. It stays in the message box.
    queuedMessage = null
  }
}

/**
 * What a notice of Twitch's chat says, in the app's language where the app knows it.
 * @param {ReturnType<typeof parseTwitchChatNotice>} notice
 * @param {{ channel: string, text: string }} command
 */
function describeChatNotice(notice, command) {
  const channel = props.channelName || command.channel.replace(/^#/, '')
  const duration = 'seconds' in notice ? formatModeDuration(notice.seconds) : ''
  switch (notice.type) {
    case 'followersOnly': return t('Twitch Chat.Chat Notices.Followers Only', { channel })
    case 'followersOnlyFollowed': return t('Twitch Chat.Chat Notices.Followers Only Followed', { channel, duration })
    case 'subscribersOnly': return t('Twitch Chat.Chat Notices.Subscribers Only', { channel })
    case 'emoteOnly': return t('Twitch Chat.Chat Notices.Emote Only')
    case 'slowMode': return t('Twitch Chat.Chat Notices.Slow Mode', { duration })
    case 'uniqueOnly': return t('Twitch Chat.Chat Notices.Unique Only')
    case 'duplicate': return t('Twitch Chat.Chat Notices.Duplicate')
    case 'rateLimited': return t('Twitch Chat.Chat Notices.Rate Limited')
    case 'timedOut': return t('Twitch Chat.Chat Notices.Timed Out', { duration })
    case 'banned': return t('Twitch Chat.Chat Notices.Banned', { channel })
    case 'channelSuspended': return t('Twitch Chat.Chat Notices.Channel Suspended')
    case 'verifiedEmail': return t('Twitch Chat.Chat Notices.Verified Email')
    case 'verifiedPhone': return t('Twitch Chat.Chat Notices.Verified Phone')
    case 'held': return t('Twitch Chat.Chat Notices.Held')
    case 'rejected': return t('Twitch Chat.Chat Notices.Rejected')
    case 'notInGoodStanding': return t('Twitch Chat.Chat Notices.Not In Good Standing')
    case 'noPermission': return t('Twitch Chat.Chat Notices.No Permission')
    case 'badCharacters': return t('Twitch Chat.Chat Notices.Bad Characters')
    case 'unknownCommand': return t('Twitch Chat.Chat Notices.Unknown Command')
    // Twitch's own words, for the notices the app doesn't name
    default: return command.text
  }
}

function sendQueuedMessage() {
  const queued = queuedMessage
  queuedMessage = null
  if (queued !== null) sendMessage(queued.text, true, queued.reply, queued.source ?? null, queued.edit ?? null)
}

/**
 * @param {string} text
 */
function updateDraft(text) {
  draft = text
  draftText.value = text
  // A new @ in place of a dismissed one suggests again.
  if (!'@:/'.includes(text[dismissedQueryStart.value] ?? '-')) dismissedQueryStart.value = -1
  updateCaret()
}

/**
 * @param {string} text
 */
function toChatMessage(text) {
  // IRC ends a message at a line break.
  return text.replaceAll(/[\r\n]+/g, ' ').trim().slice(0, MAX_MESSAGE_LENGTH)
}

/**
 * @param {string} text
 * @param {boolean} [queued] sent after waiting for the previous message
 * @param {TwitchChatReply | null} [reply] the message it answers
 * @param {string | null} [source] what the user typed, when the message is its translation
 * @param {EditedTranslation | null} [edit] set when the message is a translation the user edited
 */
function sendMessage(text, queued = false, reply = replyTarget.value, source = null, edit = null) {
  const typed = toChatMessage(text)
  if (!typed || !joined.value || socket?.readyState !== WebSocket.OPEN) return
  // Twitch no longer takes commands in chat, so the app runs the ones it knows.
  // Only what the user typed is a command, never a translation of it.
  const color = source === null ? /^\/color(?:\s+(.*))?$/i.exec(typed) : null
  if (color) {
    changeColor(color[1]?.trim() ?? '', typed)
    return
  }
  if (pendingMessage !== null) {
    queuedMessage = { text: typed, reply, source, edit }
    return
  }
  const { text: body, action } = source === null ? parseTwitchAction(typed) : { text: typed, action: false }
  // Like Twitch's own chat, a reply starts with a mention, for chats that don't show replies.
  // A message that fills the limit leaves it out, which keeps all of the text.
  const mentioned = reply && getReplyMentionLength(body, reply) === 0 ? `${getMentionHandle(reply)} ${body}` : body
  const message = mentioned.length <= MAX_MESSAGE_LENGTH ? mentioned : body
  // `/me` is an IRC action, which Twitch shows in the color of the name.
  socket.send(`${reply ? `@reply-parent-msg-id=${reply.id} ` : ''}PRIVMSG #${props.target.id} :${action ? `\u0001ACTION ${message}\u0001` : message}\r\n`)
  pendingMessage = { text: message, reply, action }
  // Twitch dropped it, so a new connection starts over without it.
  pendingTimer = setTimeout(reconnect, CONFIRMATION_TIMEOUT_MS)
  chatNotice.value = ''
  // A message that waited leaves what the user typed since.
  // A translation clears what the user typed, unless they typed on while it loaded.
  // An edited translation is what the message box held.
  const submitted = edit !== null ? typed : source
  if (submitted !== null ? toChatMessage(draft) === submitted : !queued || toChatMessage(draft) === typed) {
    composer.value?.clear()
    // Answering in a thread goes on until the thread closes.
    if (replyTarget.value === reply && (reply === null || openThreadId.value !== reply.threadId)) replyTarget.value = null
  }
  // The user can take back what they typed, in their own language, or their edit,
  // which a refused message would lose otherwise.
  rememberSent(edit !== null ? typed : source ?? typed, edit)
  recordTwitchEmoteUses(body.split(' ').filter(word => composerEmotes.value.has(word)))
  frequentEmotesVersion.value++
  // Shows the message once Twitch confirms it.
  liveChatList.stayAtEnd = true
}

/**
 * @param {string} value a color Twitch names, or `#RRGGBB`
 * @param {string} typed the command
 */
async function changeColor(value, typed) {
  const signedIn = account.value
  const color = parseTwitchChatColor(value)
  if (!signedIn) return
  if (color === null) {
    // It says how to use it.
    chatNotice.value = t('Twitch Chat.Commands.Color')
    return
  }
  composer.value?.clear()
  rememberSent(typed)
  try {
    const changed = await withTwitchAccount(current => setTwitchChatColor(appFetch, current.accessToken, color), signedIn)
    if (stopped) return
    ownColor = changed
    chatNotice.value = t('Twitch Chat.Color Changed', { color: changed })
  } catch (error) {
    if (!stopped) chatNotice.value = t('Twitch Chat.Color Failed', { error: error?.message ?? String(error) })
  }
}

/**
 * A page of the saved chat, or of Twitch's replay without one, or when its file can't be read.
 * @param {number | { index: number }} position
 */
async function getReplayPage(position) {
  const file = await props.savedChat?.opened
  return file
    ? { ...await file.getPage(position), channelId: file.video.channelId }
    : await getTwitchReplayPage(props.target.id, position)
}

/**
 * Whether enough messages wait for the player to reach them. Where the chat is
 * fast, fewer seconds do, as the buffer would drop messages before they show.
 */
function isReplayAhead() {
  return fetchedUntil >= replaySecond.value + REPLAY_AHEAD_SECONDS ||
    messages.value.at(-MAX_REPLAY_BUFFER_MESSAGES / 2)?.offset > replaySecond.value
}

async function fetchReplay() {
  const currentTime = replaySecond.value
  if (props.seeking || fetching || retryTimer || exhausted || stopped || isReplayAhead()) return
  fetching = true
  const generation = replayGeneration
  let failed = false
  try {
    const page = await getReplayPage(nextPosition ?? currentTime)
    if (generation !== replayGeneration || stopped || props.seeking) return
    if (page.channelId !== null) channelId.value = page.channelId
    addMessages(page.messages)
    fetchedUntil = page.messages.at(-1)?.offset ?? currentTime
    nextPosition = page.next
    exhausted = page.next === null
    errorMessage.value = ''
  } catch (error) {
    if (generation === replayGeneration) {
      console.error('Twitch chat replay failed', error)
      errorMessage.value = t('Video["Live Chat is unavailable for this stream. It may have been disabled by the uploader."]')
      failed = true
    }
  } finally {
    fetching = false
    if (generation !== replayGeneration && !stopped) fetchReplay()
    else if (failed && !stopped) {
      retryTimer = setTimeout(() => {
        retryTimer = null
        fetchReplay()
      }, 5000)
    } else if (nextPosition !== null) fetchReplay()
  }
}

function resetReplay() {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
  replayGeneration++
  messages.value = []
  liveChatList.returnToLiveEdge()
  nextTick(() => {
    if (!scrollport.value) return
    restoreOverlayScrollTop(scrollport.value, 0)
    clampOverlayScrollTop(scrollport.value, commentList.value)
  })
  nextPosition = null
  fetchedUntil = 0
  exhausted = false
  fetchReplay()
}

watch(replaySecond, () => { if (props.target.type === 'replay') fetchReplay() })
watch(() => [visibleMessages.value[0]?.id, visibleMessages.value.at(-1)?.id, visibleMessages.value.length], scheduleScrollSync, { flush: 'post' })
watch([showLiveChatTimestamps, badgeMap, () => props.fullscreenOverlay], scheduleScrollSync, { flush: 'post' })
// The messages that arrived behind the rewards, a thread, or a card show at the end once they show again.
watch(chatConcealed, concealed => { if (!concealed) scheduleScrollSync() }, { flush: 'post' })
watch(rewardsOpen, open => {
  if (!open) liveChatList.scheduleFlush(true)
}, { flush: 'post' })
// The messages that waited show through useLiveChatList.
if (isTabPresented !== null) {
  watch(isTabPresented, presented => {
    if (presented && rewardsRefreshSkipped && rewardsOpen.value) refreshRewards()
    if (presented && sharedChatRefreshSkipped) loadSharedChat()
  }, { flush: 'post' })
}
watch([() => props.seekCount, () => props.timeOffset], () => { if (props.target.type === 'replay') resetReplay() })
// Signing in or out reconnects, so chat continues as the account in use.
watch(() => account.value?.accessToken ?? null, () => {
  if (props.target.type !== 'live' || stopped) return
  chatNotice.value = ''
  reconnect()
  loadRewards()
  loadBlockedUsers()
  loadRecentMessages()
})
document.addEventListener('visibilitychange', handleVisibilityChange)
if (props.target.type === 'live') {
  connect()
  loadRewards()
  loadBlockedUsers()
  loadRecentMessages()
} else {
  fetchReplay()
}

onBeforeUnmount(() => {
  stopped = true
  stopOutsidePress()
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  window.removeEventListener('storage', handleStorage)
  themeObserver.disconnect()
  replayGeneration++
  if (retryTimer) clearTimeout(retryTimer)
  clearInterval(rewardsTimer)
  clearTimeout(sharedChatTimer)
  if (pendingTimer !== null) clearTimeout(pendingTimer)
  socket?.close()
})

// New messages arrive at the end, and older ones scrolled by already. Rendering them needs
// everything above, so this comes last.
watch([renderedMessages, autoTranslateChat], ([items, automatic]) => {
  if (!automatic) return
  for (const item of items.slice(-MAX_AUTOMATIC_CANDIDATES)) {
    if (item.translatable) translateAutomatically(item.message.id, item.translationText)
  }
})
</script>

<style scoped src="../../components/WatchVideoLiveChat/LiveChatBase.css" />
<style scoped src="./TwitchChat.css" />
