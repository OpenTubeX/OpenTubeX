import Compression
import Foundation

/// The gzip of CompressionStream and DecompressionStream. The Compression
/// framework's ZLIB algorithm reads and writes the raw deflate data inside it.
enum Zlib {
    struct FormatError: Error, CustomStringConvertible {
        let description: String
    }

    static func compress(_ data: Data) throws -> Data {
        var output = Data([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff])
        output.append(try process(data, operation: COMPRESSION_STREAM_ENCODE))
        output.append(littleEndian(crc32(data)))
        output.append(littleEndian(UInt32(truncatingIfNeeded: data.count)))
        return output
    }

    /// Decompresses a gzip file of one member without optional header fields, as CompressionStream writes them.
    static func decompress(_ data: Data) throws -> Data {
        let bytes = [UInt8](data)
        guard bytes.count >= 18, bytes.starts(with: [0x1f, 0x8b, 8, 0]) else {
            throw FormatError(description: "Invalid gzip data")
        }
        // The decoder reads past the deflate data, so the trailer is found from the end.
        let trailer = bytes.count - 8
        let output = try process(Data(bytes[10..<trailer]), operation: COMPRESSION_STREAM_DECODE)
        guard littleEndian(crc32(output)) == Data(bytes[trailer..<trailer + 4]),
              littleEndian(UInt32(truncatingIfNeeded: output.count)) == Data(bytes[(trailer + 4)...]) else {
            throw FormatError(description: "Invalid gzip checksum")
        }
        return output
    }

    private static func process(_ data: Data, operation: compression_stream_operation) throws -> Data {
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
                    return output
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

    private static func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xffff_ffff
        for byte in data { crc = crcTable[Int((crc ^ UInt32(byte)) & 0xff)] ^ (crc >> 8) }
        return crc ^ 0xffff_ffff
    }

    private static func littleEndian(_ value: UInt32) -> Data {
        withUnsafeBytes(of: value.littleEndian) { Data($0) }
    }
}
