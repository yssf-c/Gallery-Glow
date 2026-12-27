// Optional end-to-end clock test. Compile this with ViewingTimer.swift and
// run with a list of minutes, for example TimerWalk 15 30 60 120. No UI,
// networking, artwork decoding or busy polling. An actual sleep per setting.
import Foundation

@main
enum TimerWalk {
    static func main() async throws {
        var timer = ViewingTimer()
        for argument in CommandLine.arguments.dropFirst() {
            guard let minutes = Int(argument), let length = ViewingTimer.Length(rawValue: minutes)
            else { fatalError("Choose 15, 30, 60 or 120 minutes") }
            timer.next = length
            let start = ContinuousClock.now
            timer.begin(at: start)
            guard let run = timer.run else { fatalError("No timer") }
            log("Started \(minutes) minutes")
            // Mimic changing the art halfway through a presentation. On
            // alternating stops tear down the original viewer's task, too.
            let first = Task { try await run.wait() }
            try await ContinuousClock().sleep(until: start.advanced(by: length.duration / 2))
            precondition(!timer.isDue(run))
            timer.begin()
            precondition(timer.run == run)
            if minutes.isMultiple(of: 2) {
                first.cancel()
                do {
                    try await first.value
                    fatalError("Cancelled timer returned normally")
                } catch is CancellationError {}
                try await run.wait()
            } else {
                try await first.value
            }
            let late = run.deadline.duration(to: .now)
            precondition(timer.isDue(run))
            timer.end()
            precondition(!timer.isDue(run) && timer.next == nil)
            log("Finished \(minutes) minutes, late by \(late)")
        }
    }

    static func log(_ text: String) {
        FileHandle.standardOutput.write(Data("\(Date()) \(text)\n".utf8))
    }
}
