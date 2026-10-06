import Foundation

enum APIClientError: LocalizedError {
    case unauthorized
    case server(String)
    case duplicate(DuplicateBook)
    case invalidResponse

    var errorDescription: String? {
        switch self {
        case .unauthorized: return "Sign in required."
        case .server(let message): return message
        case .duplicate(let book): return "This file was already uploaded: \(book.title)"
        case .invalidResponse: return "Couldn’t read the server response."
        }
    }
}

final class APIClient {
    private let session: URLSession

    init(session: URLSession = .shared) {
        self.session = session
    }

    func createBook(
        title: String,
        fileName: String,
        size: Int,
        contentHash: String,
        force: Bool,
        accessToken: String
    ) async throws -> CreateBookResponse {
        var request = URLRequest(url: AppConfig.apiBaseURL.appending(path: "api/books"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        let body: [String: Any] = [
            "title": title,
            "fileName": fileName,
            "size": size,
            "contentHash": contentHash,
            "force": force,
        ]
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIClientError.invalidResponse }
        if http.statusCode == 401 { throw APIClientError.unauthorized }
        if http.statusCode == 409 {
            let err = try? JSONDecoder().decode(APIErrorBody.self, from: data)
            if let dup = err?.duplicateOf { throw APIClientError.duplicate(dup) }
            throw APIClientError.server(err?.error ?? "Conflict")
        }
        guard (200..<300).contains(http.statusCode) else {
            let err = try? JSONDecoder().decode(APIErrorBody.self, from: data)
            throw APIClientError.server(err?.error ?? "Couldn’t create book (\(http.statusCode))")
        }
        return try JSONDecoder.api.decode(CreateBookResponse.self, from: data)
    }

    func startProcess(bookId: UUID, accessToken: String) async throws {
        var request = URLRequest(url: AppConfig.apiBaseURL.appending(path: "api/books/\(bookId.uuidString.lowercased())/process"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIClientError.invalidResponse }
        if http.statusCode == 401 { throw APIClientError.unauthorized }
        if http.statusCode == 409 {
            // Already processing / queued — treat as success for mobile auto-flow.
            return
        }
        guard (200..<300).contains(http.statusCode) else {
            let err = try? JSONDecoder().decode(APIErrorBody.self, from: data)
            throw APIClientError.server(err?.error ?? "Couldn’t start processing")
        }
    }

    func startAudio(bookId: UUID, accessToken: String, only: String? = nil, force: Bool = true) async throws {
        var request = URLRequest(url: AppConfig.apiBaseURL.appending(path: "api/books/\(bookId.uuidString.lowercased())/audio"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        var body: [String: Any] = ["force": force]
        if let only {
            body["only"] = only
        }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIClientError.invalidResponse }
        if http.statusCode == 401 { throw APIClientError.unauthorized }
        if http.statusCode == 409 { return }
        guard (200..<300).contains(http.statusCode) else {
            let err = try? JSONDecoder().decode(APIErrorBody.self, from: data)
            throw APIClientError.server(err?.error ?? "Couldn’t start music generation")
        }
    }

    func fetchPlayback(bookId: UUID, accessToken: String) async throws -> PlaybackResponse {
        var request = URLRequest(url: AppConfig.apiBaseURL.appending(path: "api/books/\(bookId.uuidString.lowercased())/playback"))
        request.httpMethod = "GET"
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw APIClientError.invalidResponse }
        if http.statusCode == 401 { throw APIClientError.unauthorized }
        guard (200..<300).contains(http.statusCode) else {
            let err = try? JSONDecoder().decode(APIErrorBody.self, from: data)
            throw APIClientError.server(err?.error ?? "Couldn’t load playback data")
        }
        return try JSONDecoder.api.decode(PlaybackResponse.self, from: data)
    }
}

extension JSONDecoder {
    static let api: JSONDecoder = {
        let d = JSONDecoder()
        return d
    }()
}
