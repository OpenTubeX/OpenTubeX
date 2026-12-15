/**
 * Settings that belong to one topic but live in different categories, so
 * each place links to the others. Each link names the locale key of the
 * setting's label as settings search lists it; `settingKey` picks its
 * control when it shares the label with another one.
 * @type {Record<string, { key: string, settingKey?: string }[]>}
 */
export const RELATED_SETTINGS = {
  history: [
    { key: 'Settings.Privacy Settings.Cache Video Metadata', settingKey: 'enableVideoMetadataCache' },
    { key: 'Settings.Privacy Settings.Remove Watch History' },
    { key: 'Settings.YouTube Account Settings.YouTube Watch History' },
    { key: 'Settings.Theme Settings.Visible Search Suggestions' }
  ],
  notifications: [
    { key: 'Settings.Subscription Settings.Track Removed Videos' },
    { key: 'Settings.Distraction Free Settings.Digital Wellbeing.Silence Upload Notifications at Bedtime' }
  ],
  subscriptionFeed: [
    { key: 'Settings.Subscription Settings.Notify About New Uploads' },
    { key: 'Settings.Privacy Settings.Cache Video Metadata', settingKey: 'enableVideoMetadataCache' },
    { key: 'Settings.Channel Settings.Enable Channel Playback Settings' },
    { key: 'Settings.Download Settings.Automatic Downloads' }
  ],
  channelPlayback: [
    { key: 'Channel.Subscription settings' },
    { key: 'Settings.Download Settings.Automatic Downloads' }
  ],
  translation: [
    { key: 'Settings.Player Settings.Auto Select Dubs' },
    { key: 'Settings.Player Settings.Caption Appearance.Auto-select Translated Captions' },
    { key: 'Settings.Player Settings.Voice-over Translation.Enable' }
  ],
  playerAppearance: [
    { key: 'Settings.Player Settings.Sections.Player Controls' },
    { key: 'Settings.Control Bar.Title' }
  ],
  playerControls: [
    { key: 'Settings.Control Bar.Title' },
    { key: 'Settings.Theme Settings.Use Grid Player Menu' }
  ],
  tabs: [
    { key: 'Settings.General Settings.Startup Behavior.Startup Behavior' },
    { key: 'Settings.General Settings.Remember Tab Navigation History' }
  ],
  videoListDisplay: [
    { key: 'Settings.Distraction Free Settings.Display Titles Without Excessive Capitalisation' },
    { key: 'Settings.Distraction Free Settings.Shorten View Counts' },
    { key: 'Settings.Distraction Free Settings.Show Watch Dates' }
  ]
}
