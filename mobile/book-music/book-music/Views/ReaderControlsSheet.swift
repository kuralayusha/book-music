import SwiftUI

struct ReaderControlsSheet: View {
    @Bindable var audio: ReaderAudioEngine
    @Binding var musicVolume: Double
    @Binding var backgroundVolume: Double
    var onPlay: () -> Void

    var body: some View {
        VStack(spacing: 28) {
            Capsule()
                .fill(.secondary.opacity(0.35))
                .frame(width: 40, height: 5)
                .padding(.top, 10)

            Spacer(minLength: 0)

            Button {
                if audio.isPlaying {
                    audio.pause()
                } else {
                    onPlay()
                }
            } label: {
                Image(systemName: audio.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 96, height: 96)
                    .symbolRenderingMode(.hierarchical)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(audio.isPlaying ? "Pause" : "Play")

            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Tema müziği")
                        .font(.subheadline.weight(.medium))
                    Slider(value: $musicVolume, in: 0...1)
                        .onChange(of: musicVolume) { _, value in
                            audio.setMusicVolume(Float(value))
                        }
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Arka plan")
                        .font(.subheadline.weight(.medium))
                    Slider(value: $backgroundVolume, in: 0...1)
                        .onChange(of: backgroundVolume) { _, value in
                            audio.setBackgroundVolume(Float(value))
                        }
                }
            }
            .padding(.horizontal, 28)

            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }
}
