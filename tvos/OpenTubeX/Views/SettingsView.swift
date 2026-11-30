import CoreImage.CIFilterBuiltins
import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var app: AppModel

    var body: some View {
        List {
            Section(t(.profileSelect)) {
                ForEach(app.profiles) { profile in
                    Button {
                        app.switchProfile(profile)
                    } label: {
                        HStack {
                            Text(profile.name)
                            Spacer()
                            if profile.isActive { Image(systemName: "checkmark") }
                        }
                    }
                }
            }
            Section(t(.sync)) {
                SyncSection()
            }
            Section(t(.about)) {
                LabeledContent("OpenTubeX", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
            }
        }
        .frame(maxWidth: 1200)
    }
}

/// The sync account: its state, or pairing with a device that already syncs.
struct SyncSection: View {
    @EnvironmentObject private var app: AppModel
    @State private var serverUrl = ""
    @State private var pairing: PairingCode?

    struct PairingCode: Decodable, Identifiable {
        let url: String
        let expiresAt: Double
        var id: String { url }
    }

    var body: some View {
        if let status = app.syncStatus, status.configured {
            if let server = status.serverUrl { LabeledContent(t(.serverUrl), value: server) }
            if let lastSync = status.lastSync {
                Text(t(.lastSynced, ["date": Date(timeIntervalSince1970: lastSync / 1000).formatted(date: .abbreviated, time: .shortened)]))
                    .foregroundStyle(.secondary)
            }
            if let error = status.error { Text(error).foregroundStyle(.red) }
            Button(t(.syncNow)) { app.syncNow() }
            Button(t(.disconnect), role: .destructive) { app.disconnectSync() }
        } else {
            TextField(t(.serverUrl), text: $serverUrl)
                .textContentType(.URL)
                .onAppear {
                    serverUrl = app.syncStatus?.serverUrl ?? ""
                    #if DEBUG
                    // `-syncServer <URL> -pair YES` starts pairing at launch and writes the code to
                    // pairing-code.txt in the app's temporary folder, for testing without the remote.
                    if let server = UserDefaults.standard.string(forKey: "syncServer") { serverUrl = server }
                    if UserDefaults.standard.bool(forKey: "pair") { startPairing() }
                    #endif
                }
            Button(t(.pairWithExistingDevice), action: startPairing)
                // Pairing transfers the privacy key, so only over an encrypted connection.
                .disabled(!serverUrl.lowercased().hasPrefix("https://"))
            .fullScreenCover(item: $pairing) { code in
                PairingView(code: code)
            }
        }
    }
}

extension SyncSection {
    private func startPairing() {
        app.perform {
            let code = try await app.core.invoke("startPairing", ["serverUrl": serverUrl], as: PairingCode.self)
            #if DEBUG
            try? code.url.write(to: FileManager.default.temporaryDirectory.appendingPathComponent("pairing-code.txt"), atomically: true, encoding: .utf8)
            #endif
            pairing = code
        }
    }
}

/// Shows the pairing code for a connected device to scan, then the code to compare.
struct PairingView: View {
    let code: SyncSection.PairingCode
    @EnvironmentObject private var app: AppModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 50) {
            switch app.pairingState.stage {
            case "confirm":
                Text(t(.comparePairingCodes)).font(.title2.weight(.bold))
                Text(app.pairingState.verificationCode ?? "")
                    .font(.system(size: 120, weight: .bold, design: .monospaced))
                Text(t(.pairingCodeMatchHint)).foregroundStyle(.secondary)
                HStack(spacing: 40) {
                    Button(t(.pairingCodesMatch)) {
                        app.perform { _ = try await app.core.invoke("confirmPairing") }
                    }
                    Button(t(.cancel), role: .cancel) { cancel() }
                }
            case "finishing":
                ProgressView()
                Text(t(.completingPairing))
            case "done":
                Image(systemName: "checkmark.circle").font(.system(size: 120))
                Text(t(.pairingCompleted)).font(.title2)
                Button(t(.close)) { dismiss() }
            case "error":
                Text(app.pairingState.error ?? t(.pairingFailed)).foregroundStyle(.red)
                Button(t(.close)) { dismiss() }
            default:
                Text(t(.pairWithExistingDevice)).font(.title2.weight(.bold))
                if let image = QRCode.image(for: code.url) {
                    Image(uiImage: image)
                        .interpolation(.none)
                        .resizable()
                        .frame(width: 480, height: 480)
                }
                Text(t(.pairingHint))
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 1100)
                Text(t(.pairingWarning))
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 1100)
                Text(t(.pairingExpires, ["time": Date(timeIntervalSince1970: code.expiresAt > 1e11 ? code.expiresAt / 1000 : code.expiresAt).formatted(date: .omitted, time: .shortened)]))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Button(t(.cancel), role: .cancel) { cancel() }
            }
        }
        .padding(80)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.black)
        #if DEBUG
        // `-confirmPairing YES` confirms the codes, for testing without the remote.
        .onChange(of: app.pairingState.stage) { _, stage in
            if stage == "confirm", UserDefaults.standard.bool(forKey: "confirmPairing") {
                app.perform { _ = try await app.core.invoke("confirmPairing") }
            }
        }
        #endif
    }

    private func cancel() {
        app.perform { _ = try await app.core.invoke("cancelPairing") }
        dismiss()
    }
}

enum QRCode {
    static func image(for text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 12, y: 12)),
              let image = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: image)
    }
}
