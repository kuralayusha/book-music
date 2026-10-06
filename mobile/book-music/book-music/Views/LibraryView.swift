import SwiftUI

struct LibraryView: View {
    @Environment(AppSession.self) private var session
    @Namespace private var coverZoom
    @State private var path = NavigationPath()
    @State private var books: [BookRow] = []
    @State private var readyThemes: Set<UUID> = []
    @State private var activeAudioRuns: Set<UUID> = []
    @State private var errorMessage: String?
    @State private var isLoading = true
    @State private var pollTask: Task<Void, Never>?

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if isLoading && books.isEmpty {
                    ProgressView("Loading…")
                } else if books.isEmpty {
                    ContentUnavailableView(
                        "Library is empty",
                        systemImage: "books.vertical",
                        description: Text("Add a new book from the top right.")
                    )
                } else {
                    List(books) { book in
                        Button {
                            guard canRead(book) else { return }
                            path.append(book.id)
                        } label: {
                            BookLibraryRow(
                                book: book,
                                canRead: canRead(book),
                                isMakingAudio: isMakingAudio(book),
                                namespace: coverZoom
                            )
                        }
                        .buttonStyle(.plain)
                    }
                    .listStyle(.plain)
                    .refreshable { await refresh() }
                }
            }
            .navigationTitle("Library")
            .navigationDestination(for: UUID.self) { id in
                if let book = books.first(where: { $0.id == id }) {
                    ReaderView(bookId: book.id, bookTitle: book.title)
                        .navigationTransition(.zoom(sourceID: book.id, in: coverZoom))
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Sign out") {
                        Task { await session.signOut() }
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink {
                        UploadBookView()
                    } label: {
                        Label("Add new book", systemImage: "plus")
                    }
                }
            }
            .overlay(alignment: .bottom) {
                if let errorMessage {
                    Text(errorMessage)
                        .font(.footnote)
                        .foregroundStyle(.red)
                        .padding()
                }
            }
        }
        .task {
            await refresh()
            startPolling()
        }
        .onDisappear {
            pollTask?.cancel()
        }
    }

    private func canRead(_ book: BookRow) -> Bool {
        book.status == "ready" && readyThemes.contains(book.id) && !activeAudioRuns.contains(book.id)
    }

    private func isMakingAudio(_ book: BookRow) -> Bool {
        book.status == "ready" && (!readyThemes.contains(book.id) || activeAudioRuns.contains(book.id))
    }

    private func startPolling() {
        pollTask?.cancel()
        pollTask = Task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(4))
                if Task.isCancelled { break }
                await refresh()
            }
        }
    }

    private func refresh() async {
        let repo = BookRepository(session: session)
        do {
            let fetched = try await repo.fetchBooks()
            let themes = try await repo.fetchReadyThemes()
            let audioRuns = try await repo.fetchActiveAudioRuns()
            books = fetched
            readyThemes = themes
            activeAudioRuns = audioRuns
            await repo.autoStartAudioIfNeeded(for: fetched, themes: themes, activeAudio: audioRuns)
            // Refresh themes/runs after possible audio kickoff
            readyThemes = (try? await repo.fetchReadyThemes()) ?? themes
            activeAudioRuns = (try? await repo.fetchActiveAudioRuns()) ?? audioRuns
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
        isLoading = false
    }
}

private struct BookLibraryRow: View {
    let book: BookRow
    let canRead: Bool
    let isMakingAudio: Bool
    var namespace: Namespace.ID

    var body: some View {
        HStack(spacing: 14) {
            cover
            VStack(alignment: .leading, spacing: 4) {
                Text(book.title)
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                Text(statusText)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            trailing
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
        .accessibilityAddTraits(canRead ? .isButton : [])
    }

    private var cover: some View {
        RoundedRectangle(cornerRadius: 5, style: .continuous)
            .fill(Color(uiColor: .tertiarySystemFill))
            .overlay {
                Image(systemName: "book.closed.fill")
                    .font(.title2)
                    .foregroundStyle(.secondary)
            }
            .overlay {
                RoundedRectangle(cornerRadius: 5, style: .continuous)
                    .strokeBorder(.black.opacity(0.08), lineWidth: 0.5)
            }
            .frame(width: 48, height: 68)
            .matchedTransitionSource(id: book.id, in: namespace)
    }

    @ViewBuilder
    private var trailing: some View {
        if book.isProcessing || isMakingAudio {
            ProgressView()
        } else if canRead {
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.bold))
                .foregroundStyle(.white)
                .frame(width: 28, height: 28)
                .background(.tint, in: Circle())
                .accessibilityLabel("Read")
        }
    }

    private var statusText: String {
        if book.isProcessing {
            return "Preparing · about ~3 min"
        }
        if isMakingAudio {
            return "Creating music · about ~6 min"
        }
        if book.status == "failed" {
            return book.error ?? "Error"
        }
        if canRead {
            return "Ready to read"
        }
        return book.statusLabel
    }
}
