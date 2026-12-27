import Foundation

nonisolated struct ArtConditions: Equatable, Sendable {
    var cloud: Float
    var rain: Float
    var wind: Float
    var latitude: Double?
    var longitude: Double?

    static let clear = ArtConditions(cloud: 0, rain: 0, wind: 0.25)

    // 0 = sunrise, 0.5 = noon, 1 = sunset. Manual modes use device
    // civil time. Local mode approximates solar noon and seasonal day length.
    func sunPhase(at date: Date, calendar: Calendar = .current) -> Float {
        let clock = calendar.dateComponents([.hour, .minute, .second], from: date)
        let hour = Double(clock.hour ?? 0) + Double(clock.minute ?? 0) / 60 + Double(clock.second ?? 0) / 3600
        guard let latitude, let longitude else { return Float((hour - 6) / 12) }
        // Seasons follow the solar year regardless of the user's display calendar.
        var solar = Calendar(identifier: .gregorian)
        solar.timeZone = calendar.timeZone
        let day = Double(solar.ordinality(of: .day, in: .year, for: date) ?? 1)
        let declination = 0.409 * sin(2 * .pi * (day - 81) / 365.25)
        let cosine = -tan(latitude * .pi / 180) * tan(declination)
        if cosine >= 1 { return -0.5 }
        if cosine <= -1 { return 0.5 }
        let length = max(0.1, 24 * acos(cosine) / .pi)
        let offset = Double(calendar.timeZone.secondsFromGMT(for: date)) / 3600
        let local = (hour - offset + longitude / 15 + 48).truncatingRemainder(dividingBy: 24)
        return Float(0.5 + (local - 12) / length)
    }
}

nonisolated struct WeatherReport: Decodable {
    struct Hour: Decodable {
        struct DataPoint: Decodable {
            struct Instant: Decodable {
                struct Details: Decodable {
                    // MET Norway may leave values out of distant hours.
                    let cloud_area_fraction: Float?
                    let wind_speed: Float?
                }
                let details: Details
            }
            struct Next: Decodable {
                struct Details: Decodable { let precipitation_amount: Float? }
                let details: Details
            }
            let instant: Instant
            let next_1_hours: Next?
        }
        let time: Date
        let data: DataPoint
    }
    struct Forecast: Decodable { let timeseries: [Hour] }
    let properties: Forecast

    func conditions(at date: Date) throws -> ArtConditions {
        // Near the top of the hour, or on a slow clock, a new forecast can start
        // slightly ahead. Its first hour is still the closest one available.
        let current = properties.timeseries.last { $0.time <= date }
        guard let hour = current ?? properties.timeseries.first,
              (-3600..<7200).contains(date.timeIntervalSince(hour.time)),
              let cloud = hour.data.instant.details.cloud_area_fraction,
              let wind = hour.data.instant.details.wind_speed,
              let mm = hour.data.next_1_hours?.details.precipitation_amount,
              mm >= 0 else { throw URLError(.cannotParseResponse) }
        return ArtConditions(cloud: min(1, max(0, cloud / 100)),
                             rain: min(1, sqrt(mm / 6)), wind: min(1, max(0, wind / 12)))
    }

    func nextHour(after date: Date) -> Date? {
        properties.timeseries.first { $0.time > date }?.time
    }
}

/// Values presented to the shader, including the sun's position. The location
/// itself is never interpolated or stored in the displayed frame.
nonisolated struct WeatherFrame: Equatable, Sendable {
    var cloud: Float
    var rain: Float
    var wind: Float
    var phase: Float

    init(_ conditions: ArtConditions, at date: Date, calendar: Calendar = .current) {
        cloud = conditions.cloud
        rain = conditions.rain
        wind = conditions.wind
        phase = conditions.sunPhase(at: date, calendar: calendar)
    }
}

/// Only the sun follows the civil clock. Drive animation with monotonic
/// seconds, excluding time spent in Siri or another system overlay.
nonisolated struct PaintingClock: Sendable {
    private var start: TimeInterval
    private var pause: TimeInterval?

    init(startingAt time: TimeInterval) { start = time }

    func elapsed(at time: TimeInterval) -> TimeInterval {
        max(0, (pause ?? time) - start)
    }

    mutating func setActive(_ active: Bool, at time: TimeInterval) {
        if active, let pause {
            start += max(0, time - pause)
            self.pause = nil
        } else if !active, pause == nil {
            pause = time
        }
    }
}

nonisolated struct WeatherTransition: Sendable {
    static let duration: TimeInterval = 1.25
    private var target: ArtConditions
    private var origin: WeatherFrame?
    private var started: TimeInterval = 0

    init(_ conditions: ArtConditions) {
        target = conditions
    }

    mutating func move(to conditions: ArtConditions, at date: Date, time: TimeInterval, calendar: Calendar = .current) {
        guard conditions != target else { return }
        // A second remote press can arrive mid-fade. Depart from the frame
        // actually on screen, even if we never reached the old destination.
        origin = sample(at: date, time: time, calendar: calendar)
        started = time
        target = conditions
    }

    func sample(at date: Date, time: TimeInterval, calendar: Calendar = .current) -> WeatherFrame {
        var frame = WeatherFrame(target, at: date, calendar: calendar)
        let elapsed = time - started
        guard let origin, elapsed < Self.duration else { return frame }
        let amount = Float(max(0, elapsed) / Self.duration)
        func mix(_ a: Float, _ b: Float) -> Float { a + amount * (b - a) }
        frame.cloud = mix(origin.cloud, frame.cloud)
        frame.rain = mix(origin.rain, frame.rain)
        frame.wind = mix(origin.wind, frame.wind)
        // Solar midnight and civil midnight need not agree. Travel through
        // darkness between dusk and dawn, including short summer nights.
        // The shader's twilight halo reaches zero at -.175 and 1.175.
        if (origin.phase < 0 && frame.phase > 1) || (origin.phase > 1 && frame.phase < 0) {
            let boundary: (Float) -> Float = { $0 < 0 ? min($0, -0.18) : max($0, 1.18) }
            if amount < 0.5 {
                frame.phase = origin.phase + 2 * amount * (boundary(origin.phase) - origin.phase)
            } else {
                frame.phase += 2 * (1 - amount) * (boundary(frame.phase) - frame.phase)
            }
        } else {
            frame.phase = mix(origin.phase, frame.phase)
        }
        return frame
    }
}
