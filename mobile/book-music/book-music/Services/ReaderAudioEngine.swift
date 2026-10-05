import AVFoundation
import Foundation
import Observation

@Observable
@MainActor
final class ReaderAudioEngine {
    private var musicPlayer: AVPlayer?
    private var backgroundPlayers: [AVPlayer] = []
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
        guard isPlaying else {
            musicPlayer?.volume = 0
            return
        }
        musicPlayer?.volume = value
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
        if musicChanged, let old = musicPlayer {
            outgoing.append(old)
        }
        if bgChanged {
            outgoing.append(contentsOf: backgroundPlayers)
        }

        var incomingMusic: AVPlayer?
        if musicChanged {
            if let musicURL {
                incomingMusic = loopPlayer(url: musicURL, volume: 0)
                incomingMusic?.play()
            } else {
                incomingMusic = nil
            }
            musicPlayer = incomingMusic
            currentMusicURL = musicURL
        }

        var incomingBackground: [AVPlayer] = []
        if bgChanged {
            incomingBackground = bg.map { loopPlayer(url: $0, volume: 0) }
            incomingBackground.forEach { $0.play() }
            backgroundPlayers = incomingBackground
            currentBackgroundURLs = bg
        }

        isPlaying = musicPlayer != nil || !backgroundPlayers.isEmpty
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
        musicPlayer?.volume = musicVolume
        musicPlayer?.play()
        for player in backgroundPlayers {
            player.volume = backgroundVolume
            player.play()
        }
        isPlaying = musicPlayer != nil || !backgroundPlayers.isEmpty
    }

    func pause() {
        fadeTask?.cancel()
        fadeTask = nil
        musicPlayer?.pause()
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
        musicPlayer = nil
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
        let musicPlayer = self.musicPlayer
        let backgroundPlayers = self.backgroundPlayers

        fadeTask = Task { @MainActor in
            for step in 1...steps {
                if Task.isCancelled { break }
                let t = Float(step) / Float(steps)
                for (i, player) in outgoing.enumerated() {
                    player.volume = outStarts[i] * (1 - t)
                }
                if fadeInMusic {
                    musicPlayer?.volume = musicTarget * t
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
                musicPlayer?.volume = self.isPlaying ? self.musicVolume : 0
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
        NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak player] _ in
            player?.seek(to: .zero)
            player?.play()
        }
        return player
    }
}
