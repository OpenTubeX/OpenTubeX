// @ts-check
import { generateMnemonic, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'

import { preparePrivacyKey } from './sync-server-privacy-crypto.js'
import {
  SYNC_PRIVACY_PASSPHRASE_MATCHES_PASSWORD_MESSAGE,
  SYNC_PRIVACY_PASSPHRASE_TOO_SHORT_MESSAGE,
  SYNC_RECOVERY_PHRASE_TYPO_MESSAGE,
} from './sync-server-errors.js'

const WORDS = new Set(wordlist)
const PHRASE_LENGTHS = new Set([12, 15, 18, 21, 24])

/** A random 12-word BIP39 phrase, which holds 128 bits of entropy. */
export function generateRecoveryPhrase() {
  return generateMnemonic(wordlist, 128)
}

/** @param {string} passphrase */
function phraseWords(passphrase) {
  return passphrase.trim().toLowerCase().split(/\s+/)
}

/**
 * Keyboards capitalize the first word or add spaces, so a passphrase made of
 * word-list words is compared in the form `generateRecoveryPhrase` returns.
 * @param {string} passphrase
 * @returns {string | null} The canonical phrase, or null for other passphrases
 */
export function normalizeRecoveryPhrase(passphrase) {
  const words = phraseWords(passphrase)
  return PHRASE_LENGTHS.has(words.length) && words.every(word => WORDS.has(word))
    ? words.join(' ')
    : null
}

/**
 * Throws when a privacy passphrase is too short or matches the account password.
 * @param {string} passphrase
 * @param {string} password
 */
export function assertValidPrivacyPassphrase(passphrase, password) {
  if (passphrase.length < 12) {
    throw new Error(SYNC_PRIVACY_PASSPHRASE_TOO_SHORT_MESSAGE)
  }
  // A recovery phrase derives the key in its canonical form, which anyone who
  // knows the password could also compute from it.
  const canonical = (/** @type {string} */ value) => normalizeRecoveryPhrase(value) ?? value
  if (canonical(passphrase) === canonical(password ?? '')) {
    throw new Error(SYNC_PRIVACY_PASSPHRASE_MATCHES_PASSWORD_MESSAGE)
  }
}

/**
 * Whether the passphrase is a recovery phrase with a mistyped word: one that
 * is not in the word list or fails the phrase's checksum.
 * @param {string} passphrase
 */
function isMistypedRecoveryPhrase(passphrase) {
  const words = phraseWords(passphrase)
  if (!PHRASE_LENGTHS.has(words.length) || !words.every(word => /^[a-z]+$/.test(word))) return false
  const unknown = words.filter(word => !WORDS.has(word)).length
  if (unknown > 0) return unknown <= 2
  return !validateMnemonic(words.join(' '), wordlist)
}

/**
 * Derives the privacy key from a passphrase or recovery phrase. An existing
 * passphrase made of word-list words may differ from its canonical phrase in
 * case or spacing, so it is tried as typed when the canonical phrase fails.
 * A new key comes from the passphrase as given, in Unicode NFC: it may be a
 * custom passphrase that only resembles a recovery phrase.
 * @param {string | null | undefined} payload Encrypted data the key must decrypt, if the account has any
 * @param {string} passphrase
 * @param {string} [context] What the payload holds, required with a payload
 */
export async function preparePrivacyKeyFromPassphrase(payload, passphrase, context) {
  const phrase = normalizeRecoveryPhrase(passphrase)
  // Keyboards and devices enter characters such as ä composed or decomposed.
  const composed = passphrase.normalize('NFC')
  if (!payload) return preparePrivacyKey(payload, phrase ?? composed)

  let lastError
  // Earlier versions derived keys from the passphrase without normalizing it.
  for (const candidate of new Set([phrase ?? composed, passphrase, passphrase.normalize('NFD')])) {
    try {
      return await preparePrivacyKey(payload, candidate, context)
    } catch (error) {
      lastError = error
    }
  }
  throw isMistypedRecoveryPhrase(passphrase) ? new Error(SYNC_RECOVERY_PHRASE_TYPO_MESSAGE) : lastError
}
