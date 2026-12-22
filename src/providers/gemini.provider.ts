import "dotenv/config";

import {
    chatCompletionsModel,
    ProviderRegistry
} from "@future-agi/omega-core";

export const GEMINI_PROVIDER_ID = "gemini";

export function createGeminiProvider() {

    const apiKey = process.env.OMEGA_MODEL_API_KEY;
    const baseUrl = process.env.OMEGA_MODEL_BASE_URL;
    const model = process.env.OMEGA_MODEL;

    if (!apiKey || !baseUrl || !model) {
        throw new Error(
            "Missing Omega model environment configuration"
        );
    }

    return chatCompletionsModel({
        id: GEMINI_PROVIDER_ID,
        apiKey,
        baseUrl,
        model
    });
}

export function createProviderRegistry() {

    const providers = new ProviderRegistry();

    providers.register(createGeminiProvider());

    return providers;
}