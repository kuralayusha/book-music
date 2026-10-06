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
    @State private var isPaging = false
    @State private var pageWidth: CGFloat = 0
    @State private var turnSeq = 0
    @State private var showChrome = true
    @State private var pressBegan: Date?

    var body: some View {
        Group {
            if isLoading {
                ProgressView("Loading book…")
            } else if let errorMessage {
                ContentUnavailableView("Couldn’t load", systemImage: "exclamationmark.triangle", description: Text(errorMessage))
            } else if flatPages.isEmpty {
                ContentUnavailableView("No text", systemImage: "doc")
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
                .accessibilityLabel("Settings")
            }
        }
        .toolbar(showChrome ? .visible : .hidden, for: .navigationBar)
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
        .overlay {
            PopGestureDisabler()
                .frame(width: 1, height: 1)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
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
            Text(bookTitle)
                .font(.headline)
        } else {
            Menu {
                ForEach(chapters) { chapter in
                    Button(chapter.title) {
                        jumpToChapter(chapter.index)
                    }
                }
            } label: {
                HStack(spacing: 4) {
                    Text(truncatedChapterTitle(currentChapterTitle))
                        .font(.headline)
                    Image(systemName: "chevron.down")
                        .font(.caption.weight(.semibold))
                }
            }
            .accessibilityLabel(currentChapterTitle)
        }
    }

    private var currentChapterTitle: String {
        guard let page = currentPage else { return bookTitle }
        return chapters.first(where: { $0.index == page.chapterIndex })?.title ?? bookTitle
    }

    private func truncatedChapterTitle(_ title: String) -> String {
        guard title.count > 20 else { return title }
        return String(title.prefix(20)) + "..."
    }

    private var currentPage: ReaderPage? {
        guard flatPages.indices.contains(pageIndex) else { return nil }
        return flatPages[pageIndex]
    }

    private var readerBody: some View {
        VStack(spacing: 0) {
            if !showChrome {
                Rectangle()
                    .fill(Color(uiColor: .systemBackground))
                    .frame(height: 1)
                    .accessibilityHidden(true)
            }
            pagePager
            if showChrome {
                pageFooter
            }
        }
    }

    private var pagePager: some View {
        pageScroll(currentPage)
            .offset(x: dragOffset)
            .background {
                GeometryReader { geo in
                    Color.clear
                        .onAppear { pageWidth = geo.size.width }
                        .onChange(of: geo.size.width) { _, w in pageWidth = w }
                }
            }
            .overlay {
                if dragOffset < 0, pageIndex + 1 < flatPages.count {
                    pageScroll(flatPages[pageIndex + 1])
                        .offset(x: pageWidth + dragOffset)
                        .allowsHitTesting(false)
                }
                if dragOffset > 0, pageIndex > 0 {
                    pageScroll(flatPages[pageIndex - 1])
                        .offset(x: -pageWidth + dragOffset)
                        .allowsHitTesting(false)
                }
            }
            .contentShape(Rectangle())
            .simultaneousGesture(pageDrag(width: pageWidth > 1 ? pageWidth : 390))
    }

    private var pageFooter: some View {
        HStack {
            Button {
                goPrev()
            } label: {
                Label("Prev", systemImage: "chevron.left")
            }
            .disabled(pageIndex <= 0 || isPaging)

            Spacer()
            Text(pageLabel)
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer()

            Button {
                goNext()
            } label: {
                HStack(spacing: 4) {
                    Text("Next")
                    Image(systemName: "chevron.right")
                }
            }
            .disabled(pageIndex >= flatPages.count - 1 || isPaging)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .background(.bar)
    }

    private func pageScroll(_ page: ReaderPage?) -> some View {
        ScrollView {
            Text(page?.text ?? "")
                .font(.system(.body, design: .serif))
                .lineSpacing(6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.bottom, 16)
                .padding(.top, showChrome ? 16 : 8)
        }
        .id(page?.id ?? "empty")
    }

    private func pageDrag(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                if pressBegan == nil { pressBegan = Date() }
                let dx = value.translation.width
                let dy = value.translation.height
                if !isPaging {
                    if abs(dx) > abs(dy) + 6, abs(dx) > 16 { isPaging = true }
                    else { return }
                }
                if (dx > 0 && pageIndex == 0) || (dx < 0 && pageIndex >= flatPages.count - 1) {
                    dragOffset = dx * 0.22
                } else {
                    dragOffset = dx
                }
            }
            .onEnded { value in
                let dx = value.translation.width
                let dy = value.translation.height
                let dist = hypot(dx, dy)
                let duration = Date().timeIntervalSince(pressBegan ?? Date())
                pressBegan = nil

                if isPaging {
                    let predicted = value.predictedEndTranslation.width
                    let next = pageIndex < flatPages.count - 1 && (dx < -width * 0.2 || predicted < -width * 0.45)
                    let prev = pageIndex > 0 && (dx > width * 0.2 || predicted > width * 0.45)
                    if next {
                        completeTurn(to: pageIndex + 1, landingOffset: -width)
                    } else if prev {
                        completeTurn(to: pageIndex - 1, landingOffset: width)
                    } else {
                        isPaging = false
                        withAnimation(.easeOut(duration: 0.22)) { dragOffset = 0 }
                    }
                    return
                }

                if dist < 12, duration < 0.4 {
                    var snap = Transaction()
                    snap.disablesAnimations = true
                    withTransaction(snap) {
                        showChrome.toggle()
                    }
                }
            }
    }

    private func completeTurn(to index: Int, landingOffset: CGFloat) {
        isPaging = true
        turnSeq += 1
        let seq = turnSeq
        withAnimation(.easeOut(duration: 0.26)) { dragOffset = landingOffset }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(260))
            guard seq == turnSeq else { return }
            var transaction = Transaction()
            transaction.disablesAnimations = true
            withTransaction(transaction) {
                pageIndex = index
                dragOffset = 0
                isPaging = false
            }
            syncAfterPageChange()
        }
    }

    private var pageLabel: String {
        guard !flatPages.isEmpty else { return "" }
        return "\(pageIndex + 1) / \(flatPages.count)"
    }

    private func load() async {
        isLoading = true
        defer { isLoading = false }
        let repo = BookRepository(session: session)
        do {
            async let paragraphsTask = repo.fetchParagraphs(bookId: bookId)
            async let playbackTask = repo.playback(bookId: bookId)
            async let progressTask = repo.fetchProgress(bookId: bookId)
            let paragraphs = try await paragraphsTask
            let playbackData = try await playbackTask
            let savedSceneIdx = try? await progressTask
            let built = ReaderPager.buildChapters(from: paragraphs)
            chapters = built
            flatPages = built.flatMap(\.pages)
            playback = playbackData
            pageIndex = ReaderPager.pageIndex(
                forSceneIdx: savedSceneIdx,
                scenes: playbackData.scenes,
                pages: flatPages
            )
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
        turnSeq += 1
        dragOffset = 0
        isPaging = false
        pageIndex = first
        syncAfterPageChange()
    }

    private func goPrev() {
        guard pageIndex > 0, !isPaging else { return }
        completeTurn(to: pageIndex - 1, landingOffset: pageWidth > 0 ? pageWidth : 390)
    }

    private func goNext() {
        guard pageIndex < flatPages.count - 1, !isPaging else { return }
        completeTurn(to: pageIndex + 1, landingOffset: -(pageWidth > 0 ? pageWidth : 390))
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

/// Disables the back-swipe gesture only; does not change navigation bar appearance.
private struct PopGestureDisabler: UIViewRepresentable {
    func makeUIView(context: Context) -> Sentinel {
        Sentinel()
    }

    func updateUIView(_ uiView: Sentinel, context: Context) {
        uiView.setPopEnabled(false)
    }

    static func dismantleUIView(_ uiView: Sentinel, coordinator: ()) {
        uiView.setPopEnabled(true)
    }

    final class Sentinel: UIView {
        override init(frame: CGRect) {
            super.init(frame: frame)
            isUserInteractionEnabled = false
            backgroundColor = .clear
            isOpaque = false
        }

        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            setPopEnabled(window != nil ? false : true)
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            setPopEnabled(false)
        }

        func setPopEnabled(_ enabled: Bool) {
            guard let nav = findNavigationController() else { return }
            nav.interactivePopGestureRecognizer?.isEnabled = enabled
            nav.interactiveContentPopGestureRecognizer?.isEnabled = enabled
        }

        private func findNavigationController() -> UINavigationController? {
            var responder: UIResponder? = self
            while let current = responder {
                if let nav = current as? UINavigationController { return nav }
                if let vc = current as? UIViewController, let nav = vc.navigationController { return nav }
                responder = current.next
            }
            return nil
        }
    }
}
