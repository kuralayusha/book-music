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

    var isPlaying = false

    func configureSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try? session.setActive(true)
    }

    func setMusicVolume(_ value: Float) {
        musicVolume = value
        musicPlayer?.volume = isPlaying ? value : 0
    }

    func setBackgroundVolume(_ value: Float) {
        backgroundVolume = value
        for player in backgroundPlayers {
            player.volume = isPlaying ? value : 0
        }
    }

    func play(musicURL: URL?, backgroundURLs: [URL]) {
        configureSession()
        let bg = Array(backgroundURLs.prefix(3))
        if musicURL != currentMusicURL {
            musicPlayer?.pause()
            if let musicURL {
                musicPlayer = loopPlayer(url: musicURL, volume: musicVolume)
            } else {
                musicPlayer = nil
            }
            currentMusicURL = musicURL
        }
        if bg != currentBackgroundURLs {
            backgroundPlayers.forEach { $0.pause() }
            backgroundPlayers = bg.map { loopPlayer(url: $0, volume: backgroundVolume) }
            currentBackgroundURLs = bg
        }
        resume()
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
        musicPlayer?.volume = musicVolume
        musicPlayer?.play()
        for player in backgroundPlayers {
            player.volume = backgroundVolume
            player.play()
        }
        isPlaying = musicPlayer != nil || !backgroundPlayers.isEmpty
    }

    func pause() {
        musicPlayer?.pause()
        backgroundPlayers.forEach { $0.pause() }
        isPlaying = false
    }

    func toggle() {
        if isPlaying { pause() } else { resume() }
    }

    func stop() {
        pause()
        musicPlayer = nil
        backgroundPlayers = []
        currentMusicURL = nil
        currentBackgroundURLs = []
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
