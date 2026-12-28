import XCTest
@testable import unlimeety_live

final class TinyASRTests: XCTestCase {
    func testLiveDecodeUsesExternalProcessAndFlushesFinal() async throws {
        let config = try fixture(#"""
            test "$ELECTRON_RUN_AS_NODE" = 1 && test "$2" = en || exit 1
            test "$(wc -c)" -eq 64000 || exit 2
            echo '{"language":"en","segments":[{"start":0,"end":0.9,"text":"Hello"}]}'
            """#)
        defer { try? FileManager.default.removeItem(atPath: config.script) }
        let start = StartCommand(cmd: "start", model: "tinyasr", modelDir: config.dir, language: "en",
                                 tinyasr: config, sources: ["mic"], outputPath: nil, autoStopOnMeetingEnd: false)
        var finals: [LiveSession.FinalizedSegment] = []
        let stream = try await StreamingTranscriber(source: "mic", config: start) { finals.append($0) }
        await stream.feed(samples: Array(repeating: 0.1, count: 16_000))
        await stream.flush()
        XCTAssertEqual(finals.map(\.text), ["Hello"])
        XCTAssertEqual(finals.first?.speaker, "Me")
        XCTAssertEqual(finals.first?.end, 1)
    }

    func testEarlyExitDoesNotBreakHelperPipe() async throws {
        let config = try fixture("exit 7")
        defer { try? FileManager.default.removeItem(atPath: config.script) }
        let run = try config.start(language: "auto")
        do {
            _ = try await run.result(samples: Array(repeating: 0.1, count: 320_000))
            XCTFail("An early exit must fail transcription")
        } catch {
            XCTAssertTrue(error.localizedDescription.contains("status 7"))
        }
    }

    private func fixture(_ script: String) throws -> TinyASR {
        let dir = FileManager.default.temporaryDirectory
        let file = dir.appendingPathComponent(UUID().uuidString)
        try script.write(to: file, atomically: true, encoding: .utf8)
        return TinyASR(dir: dir.path, executable: "/bin/sh", script: file.path)
    }
}
