import Foundation

// Paths supplied by the main process. The CLI receives mono 16 kHz Float32
// on stdin and returns timed text in seconds. No WAV path is passed.
struct TinyASR: Decodable {
    let dir: String
    let executable: String
    let script: String?

    struct Transcript: Decodable {
        struct Segment: Decodable {
            let start: Double
            let end: Double
            let text: String
        }
        let language: String
        let segments: [Segment]
    }

    static func checked(_ config: TinyASR?) throws -> TinyASR {
        guard let config, [config.dir, config.executable].allSatisfy({ $0.hasPrefix("/") }),
              FileManager.default.isExecutableFile(atPath: config.executable),
              config.script.map({ $0.hasPrefix("/") && FileManager.default.isReadableFile(atPath: $0) }) ?? true,
              FileManager.default.isReadableFile(atPath: config.dir) else {
            throw LiveError.config("TinyASR executable or model files unavailable")
        }
        return config
    }

    func start(language: String) throws -> Run {
        let run = Run()
        run.process.executableURL = URL(fileURLWithPath: executable)
        run.process.arguments = [script, dir, language].compactMap { $0 }
        run.process.environment = script == nil ? [:] : ["ELECTRON_RUN_AS_NODE": "1"]
        run.process.standardInput = run.input
        run.process.standardOutput = run.output
        // Early child exit must not take down live capture during a pipe write.
        guard fcntl(run.input.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1) == 0 else {
            throw LiveError.model("Cannot configure TinyASR input pipe")
        }
        // waitUntilExit can strand both live decoders in Foundation run loops after the children exit.
        run.process.terminationHandler = { [exited = run.exited] _ in exited.signal() }
        try run.process.run()
        return run
    }

    struct Run {
        fileprivate let process = Process()
        fileprivate let exited = DispatchSemaphore(value: 0)
        fileprivate let input = Pipe()
        fileprivate let output = Pipe()

        func cancel() {
            if process.isRunning { process.terminate() }
        }

        func result(samples: [Float]) async throws -> Transcript {
            // Drain stdout concurrently with stdin, off the audio actor and
            // Swift's cooperative executor. Either pipe can exceed its capacity.
            async let write: Void = withCheckedThrowingContinuation { continuation in
                DispatchQueue.global().async {
                    let handle = input.fileHandleForWriting
                    defer { try? handle.close() }
                    continuation.resume(with: Result {
                        try samples.withUnsafeBytes { try handle.write(contentsOf: $0) }
                    })
                }
            }
            let data: Data = try await withCheckedThrowingContinuation { continuation in
                DispatchQueue.global().async {
                    continuation.resume(with: Result {
                        defer { cancel() }
                        let data = try output.fileHandleForReading.readToEnd() ?? Data()
                        // Only bound the interval after stdout EOF, never transcription time.
                        guard exited.wait(timeout: .now() + 2) == .success else {
                            throw LiveError.model("TinyASR exit timed out after closing stdout")
                        }
                        guard process.terminationStatus == 0 else {
                            throw LiveError.model("TinyASR exited with status \(process.terminationStatus)")
                        }
                        return data
                    })
                }
            }
            try await write
            let result = try JSONDecoder().decode(Transcript.self, from: data)
            guard result.segments.allSatisfy({ $0.start >= 0 && $0.end >= $0.start }) else {
                throw LiveError.model("Invalid TinyASR timestamps")
            }
            return result
        }
    }
}
