import SwiftUI

struct LibraryView: View {
    @Environment(AppSession.self) private var session
    @State private var books: [BookRow] = []
    @State private var readyThemes: Set<UUID> = []
    @State private var activeAudioRuns: Set<UUID> = []
    @State private var errorMessage: String?
    @State private var isLoading = true
    @State private var pollTask: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            Group {
                if isLoading && books.isEmpty {
                    ProgressView("Yükleniyor…")
                } else if books.isEmpty {
                    ContentUnavailableView(
                        "Kütüphane boş",
                        systemImage: "books.vertical",
                        description: Text("Sağ üstten yeni kitap ekleyin.")
                    )
                } else {
                    List(books) { book in
                        BookLibraryRow(
                            book: book,
                            canRead: canRead(book),
                            isMakingAudio: isMakingAudio(book)
                        )
                    }
                    .listStyle(.plain)
                    .refreshable { await refresh() }
                }
            }
            .navigationTitle("Kütüphane")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Çıkış") {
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

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(book.title)
                        .font(.headline)
                    Text(statusText)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if book.isProcessing || isMakingAudio {
                    ProgressView()
                }
            }

            if canRead {
                NavigationLink {
                    ReaderView(bookId: book.id, bookTitle: book.title)
                } label: {
                    Text("Read")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
            }
        }
        .padding(.vertical, 6)
    }

    private var statusText: String {
        if book.isProcessing {
            return "Hazırlanıyor · tahmini ~3 dk"
        }
        if isMakingAudio {
            return "Müzik oluşturuluyor · tahmini ~6 dk"
        }
        if book.status == "failed" {
            return book.error ?? "Hata"
        }
        if canRead {
            return "Okumaya hazır"
        }
        return book.statusLabel
    }
}
