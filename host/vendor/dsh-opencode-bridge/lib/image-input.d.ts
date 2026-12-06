import type { AttachmentStore, ImageAttachmentRef, ImageRequestTarget } from '@deepseek-ai/dsh-attachment';
import type { GenerateOptions } from '@deepseek-ai/dsh-llm';
import type { ImageMessageProjection } from './opencode-protocol.js';
export interface ImageInputPolicy {
    maxPixels: number;
    maxImageBytes: number;
    maxRequestImageBytes: number;
    maxImages: number;
}
export declare const DEFAULT_IMAGE_INPUT_POLICY: Readonly<ImageInputPolicy>;
export declare function resolveImageInputPolicy(input?: Partial<ImageInputPolicy>): Readonly<ImageInputPolicy>;
export declare function requestImageTarget(ref: ImageAttachmentRef, policy: ImageInputPolicy): ImageRequestTarget;
/** Prepare only request-scoped image data. No path access, global cache, or implicit image removal. */
export declare function prepareImageProjection(messages: GenerateOptions['messages'], options: {
    supportsImages: boolean;
    toolImages?: boolean;
    attachments?: Pick<AttachmentStore, 'readImageRequest'>;
    policy?: Partial<ImageInputPolicy>;
    signal?: AbortSignal;
}): Promise<ImageMessageProjection>;
