import XCTest
@testable import unlimeety_live

final class LiveSessionTests: XCTestCase {
    func testMissingInputCannotHoldRecordingUntilStop() {
        for missingMic in [true, false] {
            let mic = RecordSink()
            let system = RecordSink()
            let active = missingMic ? system : mic
            let canceller = AcousticEchoCanceller()
            let block = [Float](repeating: 0.125, count: 1_600)
            var output: [Float] = []
            for _ in 0..<23 {
                active.append(block)
                output += LiveSession.takeMixed(mic: mic, system: system, canceller: canceller)
                XCTAssertLessThan(active.count(), 16_000)
            }
            XCTAssertEqual(output.count, 32_000)
            output += LiveSession.takeMixed(mic: mic, system: system, canceller: canceller, final: true)
            XCTAssertEqual(output, [Float](repeating: 0.125, count: 23 * block.count))
            XCTAssertEqual(active.count(), 0)
        }
    }

    func testShortJitterIsPairedAndFinalTailIsPreserved() {
        let mic = RecordSink()
        let system = RecordSink()
        let canceller = AcousticEchoCanceller()
        mic.append([0.25, 0.5])
        XCTAssertTrue(LiveSession.takeMixed(mic: mic, system: system, canceller: canceller).isEmpty)
        system.append([0.25, 0.75, -0.5])
        XCTAssertEqual(LiveSession.takeMixed(mic: mic, system: system, canceller: canceller), [0.5, 1])
        XCTAssertEqual(LiveSession.takeMixed(mic: mic, system: system, canceller: canceller, final: true), [-0.5])
        XCTAssertEqual(system.count(), 0)
    }
}
