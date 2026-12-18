import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import type { PromptAttachment } from '../../types/opencode'
import { ImageLightboxModal, type LightboxImage } from './ImageLightboxModal'
import { PastedSnippetCard } from './PastedSnippetCard'
import { PastedContentModal } from './PastedContentModal'
import { QuoteCard } from './QuoteCard'
import { isQuoteAttachment } from '../../utils/quote'
import { isImageAttachment, isPastedAttachment } from '../../utils/pasted-snippets'
import { findOrphanQuoteAttachments, getQuoteAttachmentKey } from '../../utils/quote-composer'

interface PromptAttachmentBarProps {
  text: string
  attachments: PromptAttachment[]
  inspectedAttachmentKey?: string | null
  onCloseInspect?: () => void
  onRemoveAttachment: (key: string) => void
  onSavePastedContent: (key: string, newContent: string) => void
  onInlinePastedContent: (key: string, content: string) => void
}

/**
 * Renders the composer attachment strip (images, pasted snippet cards, plus orphan quote fallbacks)
 * along with its Lightbox and PastedContent inspection/edit modals. Inline @[Quote] tokens render
 * directly inside ComposerEditor instead of cluttering this strip.
 */
export function PromptAttachmentBar({
  text,
  attachments,
  inspectedAttachmentKey,
  onCloseInspect,
  onRemoveAttachment,
  onSavePastedContent,
  onInlinePastedContent,
}: PromptAttachmentBarProps) {
  const [activePastedModal, setActivePastedModal] = useState<{
    attachmentId: string
    editMode: boolean
  } | null>(null)
  const [lightboxImages, setLightboxImages] = useState<LightboxImage[]>([])
  const [lightboxIndex, setLightboxIndex] = useState(0)
  const [isLightboxOpen, setIsLightboxOpen] = useState(false)

  const barAttachments = useMemo(() => {
    const orphanSet = new Set(findOrphanQuoteAttachments(text, attachments))
    return attachments.filter((att) => !isQuoteAttachment(att) || orphanSet.has(att))
  }, [attachments, text])

  const effectiveModal = activePastedModal
    ? activePastedModal
    : inspectedAttachmentKey
      ? { attachmentId: inspectedAttachmentKey, editMode: false }
      : null

  const targetPastedAtt = effectiveModal
    ? attachments.find((a, idx) => getQuoteAttachmentKey(a, idx) === effectiveModal.attachmentId)
    : null

  const closeModal = () => {
    setActivePastedModal(null)
    onCloseInspect?.()
  }

  return (
    <>
      {barAttachments.length > 0 && (
        <div className="flex items-center gap-2.5 px-3 pt-3 pb-1.5 overflow-x-auto no-scrollbar border-b border-zinc-800/60">
          {barAttachments.map((att, idx) => {
            const attKey = getQuoteAttachmentKey(att, idx)

            if (isQuoteAttachment(att)) {
              return (
                <QuoteCard
                  key={attKey}
                  quoteId={att.pastedId || att.name || 'Quote'}
                  content={att.content || ''}
                  onClick={() =>
                    setActivePastedModal({
                      attachmentId: attKey,
                      editMode: false,
                    })
                  }
                  onRemove={() => onRemoveAttachment(attKey)}
                />
              )
            }

            if (isPastedAttachment(att)) {
              return (
                <PastedSnippetCard
                  key={attKey}
                  pastedId={att.pastedId || att.name || 'p1'}
                  content={att.content || ''}
                  onClick={() =>
                    setActivePastedModal({
                      attachmentId: attKey,
                      editMode: false,
                    })
                  }
                  onEdit={() =>
                    setActivePastedModal({
                      attachmentId: attKey,
                      editMode: true,
                    })
                  }
                  onRemove={() => onRemoveAttachment(attKey)}
                />
              )
            }

            return (
              <div
                key={attKey}
                className="relative group shrink-0 w-16 h-16 rounded-xl border border-[#2e333d] bg-[#1a1d24] overflow-hidden shadow-sm hover:border-sky-500/80 transition-all cursor-pointer"
                onClick={() => {
                  const imgAtts = attachments.filter(isImageAttachment)
                  const imgIdx = Math.max(
                    0,
                    imgAtts.findIndex((a) => a.id === att.id)
                  )
                  setLightboxImages(imgAtts.map((a) => ({ id: a.id, url: a.url, filename: a.name })))
                  setLightboxIndex(imgIdx)
                  setIsLightboxOpen(true)
                }}
              >
                <img
                  src={att.url}
                  alt={att.name || 'image'}
                  className="w-full h-full object-cover group-hover:opacity-90 transition-opacity"
                  title={att.name || '点击查看大图'}
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onRemoveAttachment(attKey)
                  }}
                  className="absolute top-1 right-1 p-0.5 rounded-full bg-black/80 hover:bg-rose-600 text-white transition-colors cursor-pointer"
                  title="Remove image"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {/* Floating Image Lightbox Modal */}
      {isLightboxOpen && (
        <ImageLightboxModal
          isOpen={isLightboxOpen}
          onClose={() => setIsLightboxOpen(false)}
          images={lightboxImages}
          initialIndex={lightboxIndex}
        />
      )}

      {/* Floating Pasted / Quote Content Modal */}
      {effectiveModal && targetPastedAtt && (
        <PastedContentModal
          isOpen={true}
          pastedId={targetPastedAtt.pastedId || targetPastedAtt.name || 'p1'}
          content={targetPastedAtt.content || ''}
          initialEditMode={effectiveModal.editMode}
          onClose={closeModal}
          onSaveContent={(newContent) =>
            onSavePastedContent(effectiveModal.attachmentId, newContent)
          }
          onInlineToInput={() =>
            onInlinePastedContent(effectiveModal.attachmentId, targetPastedAtt.content || '')
          }
        />
      )}
    </>
  )
}
