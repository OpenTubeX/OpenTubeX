// @ts-check
import { BinaryWriter, WireType } from '@bufbuild/protobuf/wire'

/**
 * A protobuf field as YouTube's request parameters use them: a varint, a
 * string, or a nested message, written in the order given.
 * @typedef {[number, number | string | ProtoField[]]} ProtoField
 */

/**
 * @param {BinaryWriter} writer
 * @param {ProtoField[]} fields
 */
function writeFields(writer, fields) {
  for (const [field, value] of fields) {
    if (typeof value === 'number') {
      writer.tag(field, WireType.Varint).uint32(value)
    } else if (typeof value === 'string') {
      writer.tag(field, WireType.LengthDelimited).string(value)
    } else {
      writer.tag(field, WireType.LengthDelimited).fork()
      writeFields(writer, value)
      writer.join()
    }
  }
  return writer
}

/**
 * Standard base64, URL-encoded, as YouTube's clients send these parameters.
 * @param {ProtoField[]} fields
 */
export function encodeProtoParams(fields) {
  return encodeURIComponent(btoa(String.fromCharCode(...writeFields(new BinaryWriter(), fields).finish())))
}

/**
 * URL-safe base64, for parameters that are a string field of other parameters.
 * @param {ProtoField[]} fields
 */
export function encodeNestedProtoParams(fields) {
  return decodeURIComponent(encodeProtoParams(fields)).replaceAll('+', '-').replaceAll('/', '_')
}
