'use client'

import { useState, useRef, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { MessageCircle, X, Send, Bot, User, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ReactMarkdown from 'react-markdown'

const CLINIC_LINK = /^\/patient\/clinics(?:\?clinic=[0-9a-f-]{36})?$/i

export function MessageContent({ content }: { content: string }) {
  const displayContent = content.replace(/\[([^\]\n]+)\]\([^)\n]*$/, '$1')

  return (
    <div className="break-words [&_p]:whitespace-pre-line [&_p+p]:mt-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:pl-1 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold">
      <ReactMarkdown
        skipHtml
        components={{
          // Reload the directory so it applies a new clinic query even when already open.
          a: ({ href, children }) => href && CLINIC_LINK.test(href) ? (
            <a href={href} className={href.includes('?clinic=')
              ? 'inline-block rounded-lg border border-[#a7cbb0] bg-[#edf7ee] px-3 py-1 font-semibold text-[#174c40] hover:bg-[#dff0df]'
              : 'font-semibold text-[#27684e] underline underline-offset-2 hover:text-[#174c40]'}>
              {children}
            </a>
          ) : <>{children}</>,
          img: ({ alt }) => <>{alt}</>,
        }}
      >
        {displayContent}
      </ReactMarkdown>
    </div>
  )
}

interface Message {
  role: 'user' | 'assistant'
  content: string
  failed?: boolean
}

const initialMessage: Message = {
  role: 'assistant',
  content: 'Hello! I\'m your AppointCare assistant. How can I help you today?',
}

export function AIAssistant() {
  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState<Message[]>([initialMessage])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const dragAreaRef = useRef<HTMLDivElement>(null)
  const sendingRef = useRef(false)

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  useEffect(() => {
    scrollToBottom()
  }, [messages])

  const sendMessage = async () => {
    const userMessage = input.trim()
    if (!userMessage || sendingRef.current) return

    sendingRef.current = true
    setInput('')
    const assistantMessageIndex = messages.length + 1
    setMessages(prev => [
      ...prev,
      { role: 'user', content: userMessage },
      { role: 'assistant', content: '' },
    ])
    setLoading(true)

    let serviceError: string | null = null
    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: userMessage, history: messages.filter((message) => !message.failed) }),
      })

      if (!response.ok) {
        const data = await response.json().catch(() => null)
        serviceError = typeof data?.error === 'string' ? data.error : 'The AI service is temporarily unavailable. Please try again later.'
        throw new Error(serviceError || 'The AI service is temporarily unavailable.')
      }

      const reader = response.body?.getReader()
      if (!reader) throw new Error('The assistant response could not be read.')

      const decoder = new TextDecoder()
      let reply = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        reply += decoder.decode(value, { stream: true })
        setMessages(prev => prev.map((msg, index) =>
          index === assistantMessageIndex ? { ...msg, content: reply } : msg
        ))
      }
      reply += decoder.decode()
      if (!reply.trim()) throw new Error('Empty response')
      setMessages(prev => prev.map((msg, index) =>
        index === assistantMessageIndex
          ? { ...msg, content: reply }
          : msg
      ))
    } catch {
      setMessages(prev => prev.map((msg, index) =>
        index === assistantMessageIndex
          ? {
              ...msg,
              failed: true,
              content: serviceError || 'The assistant could not complete its response. Please check your connection and try again.',
            }
          : index === assistantMessageIndex - 1 ? { ...msg, failed: true }
          : msg
      ))
    } finally {
      sendingRef.current = false
      setLoading(false)
    }
  }

  return (
    <>
      <div ref={dragAreaRef} className="pointer-events-none fixed inset-0 z-40" />
      {/* Floating Button */}
      <motion.button
        drag
        dragConstraints={dragAreaRef}
        dragElastic={0.12}
        dragMomentum={false}
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        whileDrag={{ scale: 1.08, cursor: 'grabbing' }}
        onClick={() => setIsOpen(!isOpen)}
        aria-label={isOpen ? 'Close AppointCare AI assistant' : 'Open AppointCare AI assistant'}
        className="fixed bottom-6 right-6 z-50 flex h-14 w-14 cursor-grab touch-none items-center justify-center rounded-full bg-[#27684e] text-white shadow-[0_10px_30px_rgba(23,76,64,0.3)] ring-4 ring-[#fafffa] transition-colors hover:bg-[#174c40]"
      >
        {isOpen ? <X className="w-6 h-6" /> : <MessageCircle className="w-6 h-6" />}
      </motion.button>

      {/* Chat Window */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            className="fixed bottom-24 right-4 z-50 flex h-[min(620px,calc(100vh-8rem))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-[#c8dfca] bg-[#fafffa] shadow-[0_24px_70px_rgba(23,76,64,0.2)] sm:right-6"
          >
            {/* Header */}
            <div className="flex items-center gap-3 bg-[#174c40] p-4 text-white">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#b8e2b9] text-[#174c40]">
                <Bot className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-semibold">AppointCare AI</h3>
                <p className="text-xs text-emerald-100/75">Clinic and appointment support</p>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setMessages([initialMessage])
                  setInput('')
                }}
                aria-label="Start a new AI chat"
                title="New chat"
                className="ml-auto flex h-8 w-8 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Plus className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close AppointCare AI chat"
                className="flex h-8 w-8 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Messages */}
            <div className="flex-1 space-y-4 overflow-y-auto bg-[#f7fbf8] p-4">
              {messages.map((msg, idx) => (
                <div
                  key={idx}
                  className={`flex gap-2 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  {msg.role === 'assistant' && (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#dff0df]">
                      <Bot className="h-4 w-4 text-[#27684e]" />
                    </div>
                  )}
                  <div
                    className={`max-w-[80%] p-3 rounded-2xl text-sm ${
                      msg.role === 'user'
                        ? 'rounded-br-none bg-[#27684e] text-white'
                        : 'rounded-bl-none border border-[#d8e8da] bg-white text-[#24483d] shadow-sm'
                    }`}
                  >
                    {msg.role === 'assistant'
                      ? <MessageContent content={msg.content} />
                      : <span className="whitespace-pre-wrap break-words">{msg.content}</span>}
                  </div>
                  {msg.role === 'user' && (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#d8e8da]">
                      <User className="h-4 w-4 text-[#27684e]" />
                    </div>
                  )}
                </div>
              ))}
              {loading && (
                <div className="flex gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#dff0df]">
                    <Bot className="h-4 w-4 text-[#27684e]" />
                  </div>
                  <div className="rounded-2xl rounded-bl-none border border-[#d8e8da] bg-white p-3 shadow-sm">
                    <div className="flex gap-1">
                      <div className="h-2 w-2 animate-bounce rounded-full bg-[#80a98d]" />
                      <div className="h-2 w-2 animate-bounce rounded-full bg-[#80a98d] delay-100" />
                      <div className="h-2 w-2 animate-bounce rounded-full bg-[#80a98d] delay-200" />
                    </div>
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <div className="border-t border-[#d8e8da] bg-[#eaf5e9] p-4">
              <div className="flex gap-2">
                <Input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
                  placeholder="Type your message..."
                  className="flex-1 border-[#c8dfca] bg-white focus-visible:ring-[#4f9a6d]"
                />
                <Button 
                  size="icon" 
                  className="bg-[#27684e] text-white hover:bg-[#174c40]"
                  onClick={() => { void sendMessage() }}
                  disabled={loading}
                >
                  <Send className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}