import AVFoundation
import Foundation
import Observation

@Observable
@MainActor
final class ReaderAudioEngine {
    private let musicLoop = OverlapLooper(overlapSeconds: 1.5)
    private var backgroundPlayers: [AVPlayer] = []
    private var backgroundEndObservers: [NSObjectProtocol] = []
    private var musicVolume: Float = 0.8
    private var backgroundVolume: Float = 0.7
    private var currentMusicURL: URL?
    private var currentBackgroundURLs: [URL] = []
    private var fadeTask: Task<Void, Never>?
    private let crossfadeSeconds: Double = 1.2

    var isPlaying = false

    func configureSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try? session.setActive(true)
    }

    func setMusicVolume(_ value: Float) {
        musicVolume = value
        musicLoop.setVolume(isPlaying ? value : 0)
    }

    func setBackgroundVolume(_ value: Float) {
        backgroundVolume = value
        guard isPlaying else {
            for player in backgroundPlayers { player.volume = 0 }
            return
        }
        for player in backgroundPlayers {
            player.volume = value
        }
    }

    func play(musicURL: URL?, backgroundURLs: [URL]) {
        configureSession()
        let bg = Array(backgroundURLs.prefix(3))
        let musicChanged = musicURL != currentMusicURL
        let bgChanged = bg != currentBackgroundURLs

        if !musicChanged && !bgChanged {
            resume()
            return
        }

        var outgoing: [AVPlayer] = []
        if musicChanged {
            outgoing.append(contentsOf: musicLoop.takeOutgoing())
        }
        if bgChanged {
            outgoing.append(contentsOf: backgroundPlayers)
            clearBackgroundObservers()
        }

        if musicChanged {
            if let musicURL {
                musicLoop.attach(url: musicURL, volume: 0)
                musicLoop.play()
            } else {
                musicLoop.detach()
            }
            currentMusicURL = musicURL
        }

        if bgChanged {
            backgroundPlayers = bg.map { loopPlayer(url: $0, volume: 0) }
            backgroundPlayers.forEach { $0.play() }
            currentBackgroundURLs = bg
        }

        isPlaying = musicLoop.hasPlayers || !backgroundPlayers.isEmpty
        runCrossfade(
            outgoing: outgoing,
            fadeInMusic: musicChanged,
            fadeInBackground: bgChanged
        )
    }

    func applyScene(playback: PlaybackResponse, scene: PlaybackScene) {
        let emotionURL = playback.emotionThemes.first(where: { $0.emotion == scene.emotion })?.url
        let themeURL = emotionURL ?? playback.theme?.url
        let music = themeURL.flatMap(URL.init(string:))

        var beds = scene.beds
        if let weather = scene.weather { beds.append(weather) }
        let bg = beds.compactMap { bed -> URL? in
            guard let urlString = playback.beds.first(where: { $0.bed == bed })?.url else { return nil }
            return URL(string: urlString)
        }
        play(musicURL: music, backgroundURLs: bg)
    }

    func resume() {
        fadeTask?.cancel()
        fadeTask = nil
        musicLoop.setVolume(musicVolume)
        musicLoop.play()
        for player in backgroundPlayers {
            player.volume = backgroundVolume
            player.play()
        }
        isPlaying = musicLoop.hasPlayers || !backgroundPlayers.isEmpty
    }

    func pause() {
        fadeTask?.cancel()
        fadeTask = nil
        musicLoop.pause()
        backgroundPlayers.forEach { $0.pause() }
        isPlaying = false
    }

    func toggle() {
        if isPlaying { pause() } else { resume() }
    }

    func stop() {
        fadeTask?.cancel()
        fadeTask = nil
        pause()
        musicLoop.detach()
        clearBackgroundObservers()
        backgroundPlayers = []
        currentMusicURL = nil
        currentBackgroundURLs = []
    }

    private func runCrossfade(outgoing: [AVPlayer], fadeInMusic: Bool, fadeInBackground: Bool) {
        fadeTask?.cancel()
        let duration = crossfadeSeconds
        let steps = 24
        let stepNanos = UInt64((duration / Double(steps)) * 1_000_000_000)
        let outStarts = outgoing.map(\.volume)
        let musicTarget = musicVolume
        let bgTarget = backgroundVolume
        let backgroundPlayers = self.backgroundPlayers

        fadeTask = Task { @MainActor in
            for step in 1...steps {
                if Task.isCancelled { break }
                let t = Float(step) / Float(steps)
                for (i, player) in outgoing.enumerated() {
                    player.volume = outStarts[i] * (1 - t)
                }
                if fadeInMusic {
                    self.musicLoop.setVolume(musicTarget * t)
                }
                if fadeInBackground {
                    for player in backgroundPlayers {
                        player.volume = bgTarget * t
                    }
                }
                try? await Task.sleep(nanoseconds: stepNanos)
            }
            for player in outgoing {
                player.pause()
                player.replaceCurrentItem(with: nil)
            }
            if Task.isCancelled { return }
            if fadeInMusic {
                self.musicLoop.setVolume(self.isPlaying ? self.musicVolume : 0)
            }
            if fadeInBackground {
                for player in backgroundPlayers {
                    player.volume = self.isPlaying ? self.backgroundVolume : 0
                }
            }
            self.fadeTask = nil
        }
    }

    private func loopPlayer(url: URL, volume: Float) -> AVPlayer {
        let item = AVPlayerItem(url: url)
        let player = AVPlayer(playerItem: item)
        player.volume = volume
        let token = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak player] _ in
            player?.seek(to: .zero)
            player?.play()
        }
        backgroundEndObservers.append(token)
        return player
    }

    private func clearBackgroundObservers() {
        for token in backgroundEndObservers {
            NotificationCenter.default.removeObserver(token)
        }
        backgroundEndObservers = []
    }
}

/// Two players of the same theme: the next loop starts during the last ~1.5s
/// and volumes crossfade so the join is not a hard cut.
@MainActor
private final class OverlapLooper {
    private let overlapSeconds: Double
    private var primary: AVPlayer?
    private var secondary: AVPlayer?
    private var activeIsPrimary = true
    private var targetVolume: Float = 0
    private var timeObserver: Any?
    private var observedPlayer: AVPlayer?
    private var fadeTask: Task<Void, Never>?
    private var overlapStarted = false

    init(overlapSeconds: Double) {
        self.overlapSeconds = overlapSeconds
    }

    var hasPlayers: Bool { primary != nil }

    func attach(url: URL, volume: Float) {
        detach()
        targetVolume = volume
        let a = AVPlayer(url: url)
        let b = AVPlayer(url: url)
        a.volume = volume
        b.volume = 0
        primary = a
        secondary = b
        activeIsPrimary = true
        overlapStarted = false
        arm(a)
    }

    func setVolume(_ value: Float) {
        targetVolume = value
        if fadeTask == nil {
            activePlayer()?.volume = value
            idlePlayer()?.volume = 0
        }
    }

    func play() {
        activePlayer()?.play()
        if fadeTask != nil {
            idlePlayer()?.play()
        }
    }

    func pause() {
        fadeTask?.cancel()
        fadeTask = nil
        overlapStarted = false
        primary?.pause()
        secondary?.pause()
        activePlayer()?.volume = targetVolume
        idlePlayer()?.volume = 0
    }

    /// Stops loop scheduling and yields both players so a scene fade can duck them.
    func takeOutgoing() -> [AVPlayer] {
        fadeTask?.cancel()
        fadeTask = nil
        removeTimeObserver()
        let players = [primary, secondary].compactMap { $0 }
        primary = nil
        secondary = nil
        overlapStarted = false
        return players
    }

    func detach() {
        fadeTask?.cancel()
        fadeTask = nil
        removeTimeObserver()
        primary?.pause()
        secondary?.pause()
        primary?.replaceCurrentItem(with: nil)
        secondary?.replaceCurrentItem(with: nil)
        primary = nil
        secondary = nil
        overlapStarted = false
    }

    private func activePlayer() -> AVPlayer? { activeIsPrimary ? primary : secondary }
    private func idlePlayer() -> AVPlayer? { activeIsPrimary ? secondary : primary }

    private func arm(_ player: AVPlayer) {
        removeTimeObserver()
        overlapStarted = false
        let interval = CMTime(seconds: 0.15, preferredTimescale: 600)
        observedPlayer = player
        timeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
            Task { @MainActor [weak self] in
                self?.considerOverlap(at: time)
            }
        }
    }

    private func considerOverlap(at time: CMTime) {
        guard !overlapStarted, fadeTask == nil else { return }
        let duration = activePlayer()?.currentItem?.duration.seconds ?? .nan
        guard duration.isFinite, duration > 1 else { return }
        let overlap = min(overlapSeconds, duration / 4)
        guard time.seconds + overlap >= duration else { return }
        overlapStarted = true
        startOverlap(overlap: overlap)
    }

    private func startOverlap(overlap: Double) {
        guard let next = idlePlayer(), let current = activePlayer() else { return }
        next.volume = 0
        Task { @MainActor [weak self] in
            guard let self else { return }
            _ = await next.seek(to: .zero, toleranceBefore: .zero, toleranceAfter: .zero)
            next.play()
            self.fade(from: current, to: next, seconds: overlap)
        }
    }

    private func fade(from outgoing: AVPlayer, to incoming: AVPlayer, seconds: Double) {
        fadeTask?.cancel()
        let steps = 24
        let stepNanos = UInt64((max(seconds, 0.2) / Double(steps)) * 1_000_000_000)
        let outStart = outgoing.volume
        fadeTask = Task { @MainActor in
            for step in 1...steps {
                if Task.isCancelled { return }
                let t = Float(step) / Float(steps)
                outgoing.volume = outStart * (1 - t)
                incoming.volume = self.targetVolume * t
                try? await Task.sleep(nanoseconds: stepNanos)
            }
            if Task.isCancelled { return }
            outgoing.pause()
            outgoing.volume = 0
            _ = await outgoing.seek(to: .zero, toleranceBefore: .zero, toleranceAfter: .zero)
            incoming.volume = self.targetVolume
            self.activeIsPrimary.toggle()
            self.fadeTask = nil
            if let active = self.activePlayer() {
                self.arm(active)
            }
        }
    }

    private func removeTimeObserver() {
        if let token = timeObserver, let player = observedPlayer {
            player.removeTimeObserver(token)
        }
        timeObserver = nil
        observedPlayer = nil
    }
}
