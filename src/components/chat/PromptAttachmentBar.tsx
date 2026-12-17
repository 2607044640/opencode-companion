import { useState } from 'react'
import { X } from 'lucide-react'
import type { PromptAttachment } from '../../types/opencode'
import { ImageLightboxModal, type LightboxImage } from './ImageLightboxModal'
import { PastedSnippetCard } from './PastedSnippetCard'
import { PastedContentModal } from './PastedContentModal'
import { QuoteCard } from './QuoteCard'
import { isQuoteAttachment } from '../../utils/quote'
import { isImageAttachment, isPastedAttachment } from '../../utils/pasted-snippets'

interface PromptAttachmentBarProps {
  attachments: PromptAttachment[]
  onRemoveAttachment: (key: string) => void
  onSavePastedContent: (key: string, newContent: string) => void
  onInlinePastedContent: (key: string, content: string) => void
}

/**
 * Renders the composer attachment strip (quote cards, pasted snippet cards, image thumbnails)
 * along with its Lightbox and PastedContent inspection/edit modals.
 */
export function PromptAttachmentBar({
  attachments,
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

  const targetPastedAtt = activePastedModal
    ? attachments.find((a) => (a.id || a.pastedId) === activePastedModal.attachmentId)
    : null

  return (
    <>
      {attachments.length > 0 && (
        <div className="flex items-center gap-2.5 px-3 pt-3 pb-1.5 overflow-x-auto no-scrollbar border-b border-zinc-800/60">
          {attachments.map((att, idx) => {
            const attKey = att.id || att.pastedId || `att_${idx}`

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

      {/* Floating Pasted Content Modal */}
      {activePastedModal && targetPastedAtt && (
        <PastedContentModal
          isOpen={true}
          pastedId={targetPastedAtt.pastedId || targetPastedAtt.name || 'p1'}
          content={targetPastedAtt.content || ''}
          initialEditMode={activePastedModal.editMode}
          onClose={() => setActivePastedModal(null)}
          onSaveContent={(newContent) =>
            onSavePastedContent(activePastedModal.attachmentId, newContent)
          }
          onInlineToInput={() =>
            onInlinePastedContent(activePastedModal.attachmentId, targetPastedAtt.content || '')
          }
        />
      )}
    </>
  )
}
