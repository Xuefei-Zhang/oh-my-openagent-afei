import type { FallbackEntry } from "../../shared/model-requirements"
import { normalizeModel } from "../../shared/model-normalization"
import { fuzzyMatchModel } from "../../shared/model-availability"
import { transformModelForProvider } from "../../shared/provider-model-id-transform"
import { hasConnectedProvidersCache, hasProviderModelsCache } from "../../shared/connected-providers-cache"

function isExplicitHighModel(model: string): boolean {
  return /(?:^|\/)[^/]+-high$/.test(model)
}

function getExplicitHighBaseModel(model: string): string | null {
  return isExplicitHighModel(model) ? model.replace(/-high$/, "") : null
}


export function resolveModelForDelegateTask(input: {
  userModel?: string
  userFallbackModels?: string[]
  categoryDefaultModel?: string
  fallbackChain?: FallbackEntry[]
  availableModels: Set<string>
  systemDefaultModel?: string
  preferredProviderID?: string
  enforcePreferredProviderForExplicitModel?: boolean
}): { model: string; variant?: string } | undefined {
  const allowedProviders = input.preferredProviderID ? new Set([input.preferredProviderID]) : undefined
  const availableModels = allowedProviders
    ? new Set(
        Array.from(input.availableModels).filter((model) => {
          const providerID = model.split("/")[0]
          return allowedProviders.has(providerID)
        }),
      )
    : input.availableModels

  const userModel = normalizeModel(input.userModel)
  if (userModel) {
    if (allowedProviders && input.enforcePreferredProviderForExplicitModel === true) {
      const providerID = userModel.split("/")[0]
      if (allowedProviders.has(providerID)) {
        return { model: userModel }
      }
    } else {
      return { model: userModel }
    }
  }

  // Before provider cache is created (first run), skip model resolution entirely.
  // OpenCode will use its system default model when no model is specified in the prompt.
  if (availableModels.size === 0 && !hasProviderModelsCache() && !hasConnectedProvidersCache()) {
    return undefined
  }

  const categoryDefault = normalizeModel(input.categoryDefaultModel)
  const explicitHighBaseModel = categoryDefault ? getExplicitHighBaseModel(categoryDefault) : null
  const explicitHighModel = explicitHighBaseModel ? categoryDefault : undefined
  if (categoryDefault) {
    if (availableModels.size === 0) {
      if (!allowedProviders) {
        return { model: categoryDefault }
      }

      const providerID = categoryDefault.split("/")[0]
      if (allowedProviders.has(providerID)) {
        return { model: categoryDefault }
      }
    }

    const parts = categoryDefault.split("/")
    const providerHint = parts.length >= 2 ? [parts[0]] : undefined
    const match = fuzzyMatchModel(categoryDefault, availableModels, providerHint)
    if (match) {
      if (isExplicitHighModel(categoryDefault) && match !== categoryDefault) {
        return { model: categoryDefault }
      }

      return { model: match }
    }
  }

  const userFallbackModels = input.userFallbackModels
  if (userFallbackModels && userFallbackModels.length > 0) {
    if (availableModels.size === 0) {
      for (const fallbackModel of userFallbackModels) {
        const normalizedFallback = normalizeModel(fallbackModel)
        if (!normalizedFallback) continue

        if (allowedProviders) {
          const providerID = normalizedFallback.split("/")[0]
          if (!allowedProviders.has(providerID)) {
            continue
          }
        }

        return { model: normalizedFallback }
      }
    } else {
      for (const fallbackModel of userFallbackModels) {
        const normalizedFallback = normalizeModel(fallbackModel)
        if (!normalizedFallback) continue

        const parts = normalizedFallback.split("/")
        const providerHint = parts.length >= 2 ? [parts[0]] : undefined
        const match = fuzzyMatchModel(normalizedFallback, availableModels, providerHint)
        if (match) {
          return { model: match }
        }
      }
    }
  }

  const fallbackChain = input.fallbackChain
  if (fallbackChain && fallbackChain.length > 0) {
    if (availableModels.size === 0) {
      for (const entry of fallbackChain) {
        const provider = entry.providers.find((entryProvider) =>
          allowedProviders ? allowedProviders.has(entryProvider) : true,
        )
        if (provider) {
          const transformedModelId = transformModelForProvider(provider, entry.model)
          return { model: `${provider}/${transformedModelId}`, variant: entry.variant }
        }
      }
    } else {
      for (const entry of fallbackChain) {
        for (const provider of entry.providers) {
          if (allowedProviders && !allowedProviders.has(provider)) {
            continue
          }
          const fullModel = `${provider}/${entry.model}`
          const match = fuzzyMatchModel(fullModel, availableModels, [provider])
          if (match) {
            if (explicitHighModel && entry.variant === "high" && match === explicitHighBaseModel) {
              return { model: explicitHighModel }
            }

            return { model: match, variant: entry.variant }
          }
        }

        const crossProviderMatch = fuzzyMatchModel(entry.model, availableModels)
        if (crossProviderMatch) {
          if (explicitHighModel && entry.variant === "high" && crossProviderMatch === explicitHighBaseModel) {
            return { model: explicitHighModel }
          }

          return { model: crossProviderMatch, variant: entry.variant }
        }
      }
    }
  }

  const systemDefaultModel = normalizeModel(input.systemDefaultModel)
  if (systemDefaultModel) {
    return { model: systemDefaultModel }
  }

  return undefined
}
