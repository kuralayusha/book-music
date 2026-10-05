import Foundation

struct BookRow: Identifiable, Codable, Equatable {
    let id: UUID
    var title: String
    var status: String
    var currentStep: String?
    var paragraphCount: Int?
    var sceneCount: Int?
    var error: String?
    var createdAt: String?

    enum CodingKeys: String, CodingKey {
        case id, title, status, error
        case currentStep = "current_step"
        case paragraphCount = "paragraph_count"
        case sceneCount = "scene_count"
        case createdAt = "created_at"
    }

    var isProcessing: Bool {
        status == "processing" || status == "queued" || status == "uploaded"
    }

    var statusLabel: String {
        switch status {
        case "uploaded": return "Yüklendi"
        case "queued": return "Sırada"
        case "processing": return "Hazırlanıyor"
        case "ready": return "Hazır"
        case "failed": return "Hata"
        default: return status
        }
    }
}

struct AudioTrackRow: Codable, Equatable {
    let bookId: UUID?
    let kind: String
    let status: String
    let selected: Bool
    let bed: String?

    enum CodingKeys: String, CodingKey {
        case kind, status, selected, bed
        case bookId = "book_id"
    }
}

struct PipelineRunRow: Codable, Equatable {
    let id: UUID
    let bookId: UUID
    let kind: String
    let status: String

    enum CodingKeys: String, CodingKey {
        case id, kind, status
        case bookId = "book_id"
    }
}

struct ParagraphRow: Identifiable, Codable, Equatable {
    var id: Int { idx }
    let idx: Int
    let text: String
    let chapterIdx: Int?
    let isHeading: Bool

    enum CodingKeys: String, CodingKey {
        case idx, text
        case chapterIdx = "chapter_idx"
        case isHeading = "is_heading"
    }
}

struct Chapter: Identifiable, Equatable {
    var id: Int { index }
    let index: Int
    let title: String
    let pages: [ReaderPage]
}

struct ReaderPage: Identifiable, Equatable {
    let id: String
    let chapterIndex: Int
    let pageIndexInChapter: Int
    let paragraphIndices: [Int]
    let text: String
    let firstParagraphIdx: Int
}

struct CreateBookResponse: Decodable {
    let bookId: UUID
    let path: String
    let token: String
    let contentType: String
}

struct APIErrorBody: Decodable {
    let error: String?
    let duplicateOf: DuplicateBook?
}

struct DuplicateBook: Decodable {
    let id: UUID
    let title: String
}

struct PlaybackResponse: Decodable {
    let bookId: UUID
    let title: String
    let theme: PlaybackTrack?
    let emotionThemes: [EmotionTrack]
    let beds: [BedTrack]
    let scenes: [PlaybackScene]
    let expiresInSeconds: Int?
}

struct PlaybackTrack: Decodable, Equatable {
    let trackId: UUID
    let url: String?
}

struct EmotionTrack: Decodable, Equatable {
    let emotion: String
    let trackId: UUID
    let url: String?
}

struct BedTrack: Decodable, Equatable {
    let bed: String
    let trackId: UUID
    let url: String?
}

struct PlaybackScene: Decodable, Equatable {
    let idx: Int
    let startParagraph: Int
    let endParagraph: Int
    let emotion: String?
    let beds: [String]
    let weather: String?
}
