import SwiftUI

struct ReaderView: View {
    let bookId: UUID
    let bookTitle: String

    @Environment(AppSession.self) private var session
    @State private var audio = ReaderAudioEngine()
    @State private var chapters: [Chapter] = []
    @State private var flatPages: [ReaderPage] = []
    @State private var pageIndex = 0
    @State private var playback: PlaybackResponse?
    @State private var showControls = false
    @State private var musicVolume = 0.8
    @State private var backgroundVolume = 0.7
    @State private var errorMessage: String?
    @State private var isLoading = true
    @State private var dragOffset: CGFloat = 0

    var body: some View {
        Group {
            if isLoading {
                ProgressView("Kitap yükleniyor…")
            } else if let errorMessage {
                ContentUnavailableView("Okunamadı", systemImage: "exclamationmark.triangle", description: Text(errorMessage))
            } else if flatPages.isEmpty {
                ContentUnavailableView("Metin yok", systemImage: "doc")
            } else {
                readerBody
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                chapterMenu
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    showControls = true
                } label: {
                    Image(systemName: "gearshape")
                }
                .accessibilityLabel("Ayarlar")
            }
        }
        .sheet(isPresented: $showControls) {
            ReaderControlsSheet(
                audio: audio,
                musicVolume: $musicVolume,
                backgroundVolume: $backgroundVolume,
                onPlay: { playCurrentScene() }
            )
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
        }
        .task {
            await load()
        }
        .onDisappear {
            audio.stop()
        }
    }

    @ViewBuilder
    private var chapterMenu: some View {
        if chapters.isEmpty {
            Text(bookTitle).font(.headline)
        } else {
            Menu {
                ForEach(chapters) { chapter in
                    Button(chapter.title) {
                        jumpToChapter(chapter.index)
                    }
                }
            } label: {
                HStack(spacing: 4) {
                    Text(currentChapterTitle)
                        .font(.headline)
                        .lineLimit(1)
                    Image(systemName: "chevron.down")
                        .font(.caption.weight(.semibold))
                }
            }
        }
    }

    private var currentChapterTitle: String {
        guard let page = currentPage else { return bookTitle }
        return chapters.first(where: { $0.index == page.chapterIndex })?.title ?? bookTitle
    }

    private var currentPage: ReaderPage? {
        guard flatPages.indices.contains(pageIndex) else { return nil }
        return flatPages[pageIndex]
    }

    private var readerBody: some View {
        VStack(spacing: 0) {
            ScrollView {
                Text(currentPage?.text ?? "")
                    .font(.system(.body, design: .serif))
                    .lineSpacing(6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 16)
            }
            .offset(x: dragOffset)
            .gesture(
                DragGesture(minimumDistance: 40)
                    .onChanged { value in
                        if abs(value.translation.width) > abs(value.translation.height) {
                            dragOffset = value.translation.width * 0.35
                        }
                    }
                    .onEnded { value in
                        let dx = value.translation.width
                        withAnimation(.easeOut(duration: 0.2)) { dragOffset = 0 }
                        if dx < -80 {
                            goNext()
                        } else if dx > 80 {
                            goPrev()
                        }
                    }
            )

            HStack {
                Button {
                    goPrev()
                } label: {
                    Label("Prev", systemImage: "chevron.left")
                }
                .disabled(pageIndex <= 0)

                Spacer()
                Text(pageLabel)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer()

                Button {
                    goNext()
                } label: {
                    Label("Next", systemImage: "chevron.right")
                }
                .disabled(pageIndex >= flatPages.count - 1)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
            .background(.bar)
        }
    }

    private var pageLabel: String {
        guard let page = currentPage,
              let chapter = chapters.first(where: { $0.index == page.chapterIndex })
        else { return "" }
        return "\(page.pageIndexInChapter + 1) / \(chapter.pages.count)"
    }

    private func load() async {
        isLoading = true
        defer { isLoading = false }
        let repo = BookRepository(session: session)
        do {
            async let paragraphsTask = repo.fetchParagraphs(bookId: bookId)
            async let playbackTask = repo.playback(bookId: bookId)
            let paragraphs = try await paragraphsTask
            let playbackData = try await playbackTask
            let built = ReaderPager.buildChapters(from: paragraphs)
            chapters = built
            flatPages = built.flatMap(\.pages)
            playback = playbackData
            pageIndex = 0
            audio.setMusicVolume(Float(musicVolume))
            audio.setBackgroundVolume(Float(backgroundVolume))
            await saveProgressOnly()
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func jumpToChapter(_ index: Int) {
        guard let first = flatPages.firstIndex(where: { $0.chapterIndex == index }) else { return }
        pageIndex = first
        syncAfterPageChange()
    }

    private func goPrev() {
        guard pageIndex > 0 else { return }
        pageIndex -= 1
        syncAfterPageChange()
    }

    private func goNext() {
        guard pageIndex < flatPages.count - 1 else { return }
        pageIndex += 1
        syncAfterPageChange()
    }

    private func syncAfterPageChange() {
        if audio.isPlaying {
            playCurrentScene()
        }
        Task { await saveProgressOnly() }
    }

    private func playCurrentScene() {
        guard let page = currentPage, let playback else {
            audio.resume()
            return
        }
        let sceneIdx = ReaderPager.sceneIndex(for: page.firstParagraphIdx, scenes: playback.scenes)
        if let scene = playback.scenes.first(where: { $0.idx == sceneIdx }) {
            audio.applyScene(playback: playback, scene: scene)
        } else {
            audio.resume()
        }
    }

    private func saveProgressOnly() async {
        guard let page = currentPage, let playback else { return }
        let sceneIdx = ReaderPager.sceneIndex(for: page.firstParagraphIdx, scenes: playback.scenes)
        let repo = BookRepository(session: session)
        try? await repo.saveProgress(bookId: bookId, sceneIdx: sceneIdx)
    }
}
