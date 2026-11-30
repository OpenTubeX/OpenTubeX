import Compression
import Foundation

/// The formats of CompressionStream and DecompressionStream: `deflate-raw`, and
/// `deflate` and `gzip`, which wrap it with their own headers and checksums.
/// The Compression framework's ZLIB algorithm reads and writes raw deflate.
enum Zlib {
    struct FormatError: Error, CustomStringConvertible {
        let description: String
    }

    static func compress(_ data: Data, format: String) throws -> Data {
        let raw = try process(data, operation: COMPRESSION_STREAM_ENCODE)
        switch format {
        case "deflate-raw":
            return raw
        case "deflate":
            var output = Data([0x78, 0x9c])
            output.append(raw)
            output.append(bigEndian(adler32(data)))
            return output
        case "gzip":
            var output = Data([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff])
            output.append(raw)
            output.append(littleEndian(crc32(data)))
            output.append(littleEndian(UInt32(truncatingIfNeeded: data.count)))
            return output
        default:
            throw FormatError(description: "Unsupported compression format: \(format)")
        }
    }

    static func decompress(_ data: Data, format: String) throws -> Data {
        switch format {
        case "deflate-raw":
            return try process(data, operation: COMPRESSION_STREAM_DECODE)
        case "deflate":
            guard data.count >= 6, data[data.startIndex] & 0x0f == 8,
                  (UInt16(data[data.startIndex]) << 8 | UInt16(data[data.startIndex + 1])) % 31 == 0,
                  data[data.startIndex + 1] & 0x20 == 0 else { throw FormatError(description: "Invalid deflate data") }
            let output = try process(data.dropFirst(2).dropLast(4), operation: COMPRESSION_STREAM_DECODE)
            guard bigEndian(adler32(output)) == Data(data.suffix(4)) else { throw FormatError(description: "Invalid deflate checksum") }
            return output
        case "gzip":
            return try gunzip(data)
        default:
            throw FormatError(description: "Unsupported compression format: \(format)")
        }
    }

    /// Decompresses every member of a gzip file.
    private static func gunzip(_ data: Data) throws -> Data {
        let bytes = [UInt8](data)
        var output = Data()
        var offset = 0
        repeat {
            guard bytes.count - offset >= 18, bytes[offset] == 0x1f, bytes[offset + 1] == 0x8b, bytes[offset + 2] == 8 else {
                throw FormatError(description: "Invalid gzip data")
            }
            let flags = bytes[offset + 3]
            var position = offset + 10
            if flags & 4 != 0 {
                guard position + 2 <= bytes.count else { throw FormatError(description: "Invalid gzip data") }
                position += 2 + Int(bytes[position]) + Int(bytes[position + 1]) << 8
            }
            for flag in [UInt8(8), 16] where flags & flag != 0 {
                while position < bytes.count && bytes[position] != 0 { position += 1 }
                position += 1
            }
            if flags & 2 != 0 { position += 2 }
            guard position < bytes.count else { throw FormatError(description: "Invalid gzip data") }
            let (member, consumed) = try inflate(Data(bytes[position...]))
            let trailer = position + consumed
            guard trailer + 8 <= bytes.count else { throw FormatError(description: "Truncated gzip data") }
            guard littleEndian(crc32(member)) == Data(bytes[trailer..<trailer + 4]) else {
                throw FormatError(description: "Invalid gzip checksum")
            }
            output.append(member)
            offset = trailer + 8
        } while offset < bytes.count
        return output
    }

    private static func process(_ data: Data, operation: compression_stream_operation) throws -> Data {
        if operation == COMPRESSION_STREAM_DECODE { return try inflate(data).output }
        return try run(data, operation: operation).output
    }

    /// Inflates raw deflate data and returns how many input bytes it used, so trailers can be read after it.
    private static func inflate(_ data: Data) throws -> (output: Data, consumed: Int) {
        try run(data, operation: COMPRESSION_STREAM_DECODE)
    }

    private static func run(_ data: Data, operation: compression_stream_operation) throws -> (output: Data, consumed: Int) {
        let stream = UnsafeMutablePointer<compression_stream>.allocate(capacity: 1)
        defer { stream.deallocate() }
        guard compression_stream_init(stream, operation, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
            throw FormatError(description: "Unable to start zlib")
        }
        defer { compression_stream_destroy(stream) }
        let bufferSize = 64 * 1024
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: bufferSize)
        defer { buffer.deallocate() }
        var output = Data()
        return try data.withUnsafeBytes { (input: UnsafeRawBufferPointer) in
            stream.pointee.src_ptr = input.bindMemory(to: UInt8.self).baseAddress ?? UnsafePointer(buffer)
            stream.pointee.src_size = input.count
            while true {
                stream.pointee.dst_ptr = buffer
                stream.pointee.dst_size = bufferSize
                let status = compression_stream_process(stream, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
                output.append(buffer, count: bufferSize - stream.pointee.dst_size)
                switch status {
                case COMPRESSION_STATUS_OK:
                    // Decoding without progress means the input ended before the stream did.
                    if operation == COMPRESSION_STREAM_DECODE && stream.pointee.src_size == 0 && stream.pointee.dst_size == bufferSize {
                        throw FormatError(description: "Truncated deflate data")
                    }
                case COMPRESSION_STATUS_END:
                    return (output, input.count - stream.pointee.src_size)
                default:
                    throw FormatError(description: "Invalid deflate data")
                }
            }
        }
    }

    private static let crcTable: [UInt32] = (0..<256).map { index in
        var value = UInt32(index)
        for _ in 0..<8 { value = value & 1 != 0 ? 0xedb8_8320 ^ (value >> 1) : value >> 1 }
        return value
    }

    static func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xffff_ffff
        for byte in data { crc = crcTable[Int((crc ^ UInt32(byte)) & 0xff)] ^ (crc >> 8) }
        return crc ^ 0xffff_ffff
    }

    static func adler32(_ data: Data) -> UInt32 {
        var a: UInt32 = 1
        var b: UInt32 = 0
        for chunk in stride(from: 0, to: data.count, by: 5552) {
            for byte in data[(data.startIndex + chunk)..<(data.startIndex + min(chunk + 5552, data.count))] {
                a += UInt32(byte)
                b += a
            }
            a %= 65521
            b %= 65521
        }
        return b << 16 | a
    }

    private static func littleEndian(_ value: UInt32) -> Data {
        withUnsafeBytes(of: value.littleEndian) { Data($0) }
    }

    private static func bigEndian(_ value: UInt32) -> Data {
        withUnsafeBytes(of: value.bigEndian) { Data($0) }
    }
}
