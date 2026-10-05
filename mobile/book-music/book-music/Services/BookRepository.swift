import CryptoKit
import Foundation
import Supabase

enum BookRepositoryError: LocalizedError {
    case missingToken

    var errorDescription: String? {
        switch self {
        case .missingToken: return "Oturum token’ı yok."
        }
    }
}

@MainActor
final class BookRepository {
    private let session: AppSession
    private let api = APIClient()
    private let audioTriggeredKey = "book-music.audioTriggered"

    init(session: AppSession) {
        self.session = session
    }

    private var triggeredAudio: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: audioTriggeredKey) ?? []) }
        set { UserDefaults.standard.set(Array(newValue), forKey: audioTriggeredKey) }
    }

    func fetchBooks() async throws -> [BookRow] {
        try await session.client
            .from("book_music_books")
            .select("id,title,status,current_step,paragraph_count,scene_count,error,created_at")
            .order("created_at", ascending: false)
            .execute()
            .value
    }

    func fetchReadyThemes() async throws -> Set<UUID> {
        let rows: [AudioTrackRow] = try await session.client
            .from("book_music_audio_tracks")
            .select("book_id,kind,status,selected,bed")
            .eq("kind", value: "theme")
            .eq("status", value: "ready")
            .eq("selected", value: true)
            .is("bed", value: nil)
            .execute()
            .value
        return Set(rows.compactMap(\.bookId))
    }

    func fetchActiveAudioRuns() async throws -> Set<UUID> {
        let rows: [PipelineRunRow] = try await session.client
            .from("book_music_pipeline_runs")
            .select("id,book_id,kind,status")
            .eq("kind", value: "audio")
            .eq("status", value: "running")
            .execute()
            .value
        return Set(rows.map(\.bookId))
    }

    func fetchParagraphs(bookId: UUID) async throws -> [ParagraphRow] {
        // Supabase default max rows is often 1000; page through to load everything.
        let pageSize = 1000
        var all: [ParagraphRow] = []
        var from = 0
        while true {
            let to = from + pageSize - 1
            let batch: [ParagraphRow] = try await session.client
                .from("book_music_paragraphs")
                .select("idx,text,chapter_idx,is_heading")
                .eq("book_id", value: bookId.uuidString)
                .order("idx", ascending: true)
                .range(from: from, to: to)
                .execute()
                .value
            all.append(contentsOf: batch)
            if batch.count < pageSize { break }
            from += pageSize
        }
        return all
    }

    func fetchProgress(bookId: UUID) async throws -> Int? {
        guard let userId = try? await session.client.auth.session.user.id else { return nil }
        struct ProgressRow: Decodable {
            let sceneIdx: Int
            enum CodingKeys: String, CodingKey {
                case sceneIdx = "scene_idx"
            }
        }
        let rows: [ProgressRow] = try await session.client
            .from("book_music_reading_progress")
            .select("scene_idx")
            .eq("user_id", value: userId.uuidString)
            .eq("book_id", value: bookId.uuidString)
            .limit(1)
            .execute()
            .value
        return rows.first?.sceneIdx
    }

    func saveProgress(bookId: UUID, sceneIdx: Int) async throws {
        guard let userId = try? await session.client.auth.session.user.id else { return }
        struct ProgressUpsert: Encodable {
            let user_id: UUID
            let book_id: UUID
            let scene_idx: Int
            let updated_at: String
        }
        let iso = ISO8601DateFormatter().string(from: Date())
        try await session.client
            .from("book_music_reading_progress")
            .upsert(
                ProgressUpsert(user_id: userId, book_id: bookId, scene_idx: sceneIdx, updated_at: iso),
                onConflict: "user_id,book_id"
            )
            .execute()
    }

    func uploadBook(title: String, fileURL: URL, force: Bool = false) async throws -> UUID {
        await session.refreshTokenIfNeeded()
        guard let token = session.accessToken else { throw BookRepositoryError.missingToken }

        let accessed = fileURL.startAccessingSecurityScopedResource()
        defer { if accessed { fileURL.stopAccessingSecurityScopedResource() } }

        let data = try Data(contentsOf: fileURL)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        let fileName = fileURL.lastPathComponent

        let created = try await api.createBook(
            title: title,
            fileName: fileName,
            size: data.count,
            contentHash: hash,
            force: force,
            accessToken: token
        )

        try await session.client.storage
            .from(AppConfig.booksBucket)
            .uploadToSignedURL(
                created.path,
                token: created.token,
                data: data,
                options: FileOptions(contentType: created.contentType, upsert: true)
            )

        try await api.startProcess(bookId: created.bookId, accessToken: token)
        return created.bookId
    }

    /// When text pipeline finishes, kick off audio once per book.
    func autoStartAudioIfNeeded(for books: [BookRow], themes: Set<UUID>, activeAudio: Set<UUID>) async {
        await session.refreshTokenIfNeeded()
        guard let token = session.accessToken else { return }
        var triggered = triggeredAudio
        for book in books where book.status == "ready" {
            let id = book.id.uuidString
            if triggered.contains(id) { continue }
            if themes.contains(book.id) {
                triggered.insert(id)
                continue
            }
            if activeAudio.contains(book.id) {
                triggered.insert(id)
                continue
            }
            do {
                try await api.startAudio(bookId: book.id, accessToken: token)
                triggered.insert(id)
            } catch {
                // Retry on next poll.
            }
        }
        triggeredAudio = triggered
    }

    func playback(bookId: UUID) async throws -> PlaybackResponse {
        await session.refreshTokenIfNeeded()
        guard let token = session.accessToken else { throw BookRepositoryError.missingToken }
        return try await api.fetchPlayback(bookId: bookId, accessToken: token)
    }
}

enum ReaderPager {
    static let pageCharBudget = 1800

    static func buildChapters(from paragraphs: [ParagraphRow]) -> [Chapter] {
        guard !paragraphs.isEmpty else { return [] }
        let grouped = Dictionary(grouping: paragraphs) { $0.chapterIdx ?? 0 }
        let keys = grouped.keys.sorted()
        return keys.compactMap { chapterIdx -> Chapter? in
            let paras = (grouped[chapterIdx] ?? []).sorted { $0.idx < $1.idx }
            guard !paras.isEmpty else { return nil }
            let title: String
            if let heading = paras.first(where: { $0.isHeading })?.text {
                title = heading
            } else if let first = paras.first?.text {
                title = String(first.prefix(48))
            } else {
                title = "Bölüm \(chapterIdx + 1)"
            }
            let pages = paginate(paras, chapterIndex: chapterIdx)
            return Chapter(index: chapterIdx, title: title, pages: pages)
        }
    }

    private static func paginate(_ paragraphs: [ParagraphRow], chapterIndex: Int) -> [ReaderPage] {
        var pages: [ReaderPage] = []
        var bucket: [ParagraphRow] = []
        var chars = 0
        var pageIndex = 0

        func flush() {
            guard !bucket.isEmpty else { return }
            let text = bucket.map(\.text).joined(separator: "\n\n")
            let indices = bucket.map(\.idx)
            pages.append(
                ReaderPage(
                    id: "\(chapterIndex)-\(pageIndex)",
                    chapterIndex: chapterIndex,
                    pageIndexInChapter: pageIndex,
                    paragraphIndices: indices,
                    text: text,
                    firstParagraphIdx: indices[0]
                )
            )
            pageIndex += 1
            bucket = []
            chars = 0
        }

        for p in paragraphs {
            let len = p.text.count + 2
            if !bucket.isEmpty && chars + len > pageCharBudget {
                flush()
            }
            bucket.append(p)
            chars += len
        }
        flush()
        return pages
    }

    static func sceneIndex(for paragraphIdx: Int, scenes: [PlaybackScene]) -> Int {
        scenes.first(where: { paragraphIdx >= $0.startParagraph && paragraphIdx <= $0.endParagraph })?.idx
            ?? scenes.first?.idx
            ?? 0
    }

    /// Maps a saved `scene_idx` to the closest flat page (first page whose paragraph falls in that scene).
    static func pageIndex(forSceneIdx sceneIdx: Int?, scenes: [PlaybackScene], pages: [ReaderPage]) -> Int {
        guard !pages.isEmpty else { return 0 }
        guard let sceneIdx,
              let scene = scenes.first(where: { $0.idx == sceneIdx })
        else { return 0 }

        if let exact = pages.firstIndex(where: {
            $0.firstParagraphIdx >= scene.startParagraph && $0.firstParagraphIdx <= scene.endParagraph
        }) {
            return exact
        }

        let target = scene.startParagraph
        return pages.enumerated()
            .min(by: { abs($0.element.firstParagraphIdx - target) < abs($1.element.firstParagraphIdx - target) })?
            .offset ?? 0
    }
}
