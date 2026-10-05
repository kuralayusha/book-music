import Foundation

/// Values come from `LocalConfig.plist` (git-ignored). Copy
/// `LocalConfig.example.plist` to that name and fill it in.
enum AppConfig {
    static let apiBaseURL = url("API_BASE_URL")
    static let supabaseURL = url("SUPABASE_URL")
    /// Publishable (anon) key. Never put the Supabase secret key in the app.
    static let supabasePublishableKey = value("SUPABASE_PUBLISHABLE_KEY")
    static let booksBucket = "book-music-books"

    private static let values: [String: String] = {
        guard let file = Bundle.main.url(forResource: "LocalConfig", withExtension: "plist"),
              let data = try? Data(contentsOf: file),
              let plist = try? PropertyListSerialization.propertyList(from: data, format: nil),
              let dictionary = plist as? [String: String]
        else { fatalError("LocalConfig.plist is missing. See the README.") }
        return dictionary
    }()

    private static func value(_ key: String) -> String {
        guard let value = values[key], !value.isEmpty else { fatalError("\(key) is not set in LocalConfig.plist") }
        return value
    }

    private static func url(_ key: String) -> URL {
        guard let url = URL(string: value(key)) else { fatalError("\(key) is not a valid URL") }
        return url
    }
}
