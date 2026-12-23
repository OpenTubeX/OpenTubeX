import shaka from 'shaka-player'

export const RequestType = shaka.net.NetworkingEngine.RequestType
export const AdvancedRequestType = shaka.net.NetworkingEngine.AdvancedRequestType

export const { Severity: ErrorSeverity, Category: ErrorCategory, Code: ErrorCode } = shaka.util.Error
