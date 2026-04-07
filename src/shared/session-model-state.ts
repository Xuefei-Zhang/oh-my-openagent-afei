export type SessionModel = { providerID: string; modelID: string }

const sessionModels = new Map<string, SessionModel>()
const sessionModelPreferences = new Map<string, SessionModel>()

export function setSessionModel(sessionID: string, model: SessionModel): void {
  sessionModels.set(sessionID, model)
}

export function setSessionModelPreference(sessionID: string, model: SessionModel): void {
  sessionModelPreferences.set(sessionID, model)
}

export function getSessionModel(sessionID: string): SessionModel | undefined {
  return sessionModels.get(sessionID)
}

export function getSessionModelPreference(sessionID: string): SessionModel | undefined {
  return sessionModelPreferences.get(sessionID)
}

export function clearSessionModel(sessionID: string): void {
  sessionModels.delete(sessionID)
  sessionModelPreferences.delete(sessionID)
}
