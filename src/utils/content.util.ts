import type {
    ContentPart
} from "@future-agi/omega-core";

export function contentToText(

    content: string | readonly ContentPart[]

): string {

    if (typeof content === "string") {

        return content;
    }

    return content

        .flatMap(part =>

            part.type === "text"

                ? [part.text]

                : []
        )

        .join("");
}
