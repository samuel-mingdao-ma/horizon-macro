// Regenerate coordinate-preserving text from page one of a FRASER H.15 scan on macOS.
// swiftc -O research/h15_ocr.swift -o /tmp/h15-ocr
import AppKit
import PDFKit
import Vision

struct Token {
    let x: CGFloat
    let y: CGFloat
    let text: String
}

func recognize(_ path: String) throws -> String {
    guard let document = PDFDocument(url: URL(fileURLWithPath: path)),
          let page = document.page(at: 0) else {
        throw NSError(domain: "H15.PDF", code: 1)
    }
    let size = page.bounds(for: .mediaBox).size
    let scale = 2250 / max(size.width, size.height)
    let thumbnail = page.thumbnail(of: NSSize(width: size.width * scale, height: size.height * scale),
                                   for: .mediaBox)
    guard let pixels = thumbnail.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        throw NSError(domain: "H15.Raster", code: 2)
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["en-US"]
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(cgImage: pixels, options: [:]).perform([request])

    var tokens: [Token] = []
    for observation in request.results ?? [] {
        guard let candidate = observation.topCandidates(1).first else { continue }
        let string = candidate.string
        var cursor = string.startIndex
        while cursor < string.endIndex {
            while cursor < string.endIndex && string[cursor].isWhitespace {
                cursor = string.index(after: cursor)
            }
            let start = cursor
            while cursor < string.endIndex && !string[cursor].isWhitespace {
                cursor = string.index(after: cursor)
            }
            if start == cursor { continue }
            let range = start..<cursor
            if let box = try candidate.boundingBox(for: range)?.boundingBox {
                tokens.append(Token(x: box.midX, y: box.midY, text: String(string[range])))
            }
        }
    }
    tokens.sort { $0.y > $1.y }
    var lines: [[Token]] = []
    for token in tokens {
        if let first = lines.last?.first, abs(first.y - token.y) < 0.0043 {
            lines[lines.count - 1].append(token)
        } else {
            lines.append([token])
        }
    }
    return lines.map { row in
        var line = ""
        for token in row.sorted(by: { $0.x < $1.x }) {
            let start = Int((token.x * 220).rounded()) - token.text.count / 2
            line += String(repeating: " ", count: max(1, start - line.count)) + token.text
        }
        return line
    }.joined(separator: "\n")
}

do {
    for path in CommandLine.arguments.dropFirst() {
        try autoreleasepool {
            try recognize(path).write(toFile: path + ".vision.txt", atomically: true, encoding: .utf8)
        }
    }
} catch {
    FileHandle.standardError.write(Data("Unable to recognize the H.15 source PDF: \(error)\n".utf8))
    exit(1)
}
