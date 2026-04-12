import { useState, useRef, useEffect } from 'react';
import { Send, FileText, Trash2, Loader2, Sparkles, MessageSquare, Plus } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';

pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs';

const callAI = async (messages) => {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${import.meta.env.VITE_GROQ_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',  
      max_tokens: 1000,
      messages
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    console.error("API ERROR:", data);
    throw new Error(data.error?.message || 'API error');
  }

  return data.choices?.[0]?.message?.content || "No response";
};

function App() {
  const [file, setFile] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [extractedText, setExtractedText] = useState('');
  const [autoQA, setAutoQA] = useState([]);
  const [generatingQA, setGeneratingQA] = useState(false);
  const [activeTab, setActiveTab] = useState('chat');
  const [uploadProgress, setUploadProgress] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const fileInputRef = useRef(null);
  const chatEndRef = useRef(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  const extractTextFromPDF = async (file) => {
    try {
      setUploadProgress('Reading PDF...');
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({
        data: arrayBuffer,
        useWorkerFetch: false,
        isEvalSupported: false,
      }).promise;

      let fullText = '';
      const totalPages = pdf.numPages;
      setUploadProgress(`Processing ${totalPages} pages...`);

      for (let i = 1; i <= totalPages; i++) {
        setUploadProgress(`Reading page ${i} of ${totalPages}...`);
        try {
          const page = await pdf.getPage(i);
          let pageText = '';
          try {
            const textContent = await page.getTextContent();
            pageText = textContent.items
              .map(item => (item && item.str) ? item.str : '')
              .join(' ')
              .trim();
          } catch (textErr) {
            pageText = '';
          }

          if (pageText.length < 100) {
            fullText += `--- Page ${i} ---\n[Image/diagram page]\n\n`;
          } else {
            fullText += `--- Page ${i} ---\n` + pageText + '\n\n';
          }
        } catch (pageErr) {
          fullText += `--- Page ${i} ---\n[Page error]\n\n`;
        }
      }

      setUploadProgress('');
      return fullText;
    } catch (error) {
      throw new Error('Failed to load PDF. Please make sure it is a valid PDF file.');
    }
  };

  const generateAutoQA = async (text) => {
    setGeneratingQA(true);
    try {
      const chunkSize = 3000;
      const allQA = [];
      let chunkIndex = 0;

      while (chunkIndex * chunkSize < text.length) {
        const chunk = text.substring(chunkIndex * chunkSize, (chunkIndex + 1) * chunkSize);
        setUploadProgress(`Generating Q&A for part ${chunkIndex + 1}...`);

        // ✅ ADD THIS — wait 3 seconds between each chunk to avoid rate limit
        if (chunkIndex > 0) {
          await new Promise(resolve => setTimeout(resolve, 10000));  // was 3000
        }

        const responseText = await callAI([{
          role: 'user',
          content: `You are a Q&A generator. Extract question-answer pairs from the document below.

RULES:
- Generate as many Q&A pairs as possible covering everything.
- Questions must be specific. Answers must be 2-3 sentences.
- Do NOT add any intro or conclusion text.

DOCUMENT:
${chunk}

OUTPUT FORMAT (strictly follow):
###[Question here]
***[Detailed answer here]

###[Next question]
***[Next answer]`
        }]);

        const sections = responseText.split('###').filter(s => s.trim());
        sections.forEach(section => {
          const parts = section.split('***');
          if (parts.length >= 2) {
            const question = parts[0].trim();
            const answer = parts.slice(1).join('***').trim();
            if (question.length > 5 && answer.length > 10) {
              allQA.push({ question, answer });
            }
          }
        });
        chunkIndex++;
      }

      setAutoQA(allQA);
      setUploadProgress('');
    } catch (error) {
      setAutoQA([]);
    }
    setGeneratingQA(false);
  };
  const handleFileUpload = async (e) => {
    const uploadedFile = e.target.files[0];
    if (uploadedFile && uploadedFile.type === 'application/pdf') {
      setFile(uploadedFile);
      setLoading(true);
      setMessages([]);
      setAutoQA([]);

      try {
        const text = await extractTextFromPDF(uploadedFile);
        if (!text || text.trim().length < 50) {
          throw new Error('Could not extract enough content from PDF');
        }
        setExtractedText(text);
        setMessages([{
          role: 'assistant',
          content: `✅ PDF uploaded! I've read "${uploadedFile.name}" (${text.length} characters extracted).\n\n📝 Check "Auto Q&A" tab!\n💬 Ask me anything in Chat!`
        }]);
        setLoading(false);
        generateAutoQA(text).catch(() => {});
      } catch (error) {
        setLoading(false);
        setMessages([{
          role: 'assistant',
          content: `❌ Error: ${error.message}. Please try again.`
        }]);
      }
    } else {
      alert('Please upload a valid PDF file');
    }
  };

  const handleSend = async () => {
    if (!input.trim() || !extractedText) return;

    const userMessage = { role: 'user', content: input };
    setMessages(prev => [...prev, userMessage]);
    setInput('');
    setIsTyping(true);

    const pureGreeting = /^(hi|hello|hey|bye|thanks|thank you|ok|okay)[\s!?.]*$/i.test(input.trim());

    if (pureGreeting) {
      setTimeout(() => {
        setIsTyping(false);
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: '👋 Hi! How can I help you with your document? Feel free to ask me anything about it!'
        }]);
      }, 1000);
      return;
    }

    try {
      const truncatedText = extractedText.substring(0, 6000);

      const responseText = await callAI([{
        role: 'user',
        content: `You are a helpful document Q&A assistant.

Document content:
${truncatedText}

User asked: "${input}"

Instructions:
- Answer the question based on the document content
- If the question uses abbreviations like ai, ann, ml, svm, cnn - understand them and answer
- If the topic is not in the document, say so and suggest a related topic
- Always give a clear helpful answer.`
      }]);

      setIsTyping(false);
      setMessages(prev => [...prev, { role: 'assistant', content: responseText }]);
    } catch (error) {
      setIsTyping(false);
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: `❌ Error: ${error.message}. Please try again.`
      }]);
    }
    setLoading(false);
  };

  const handleClear = () => {
    setFile(null);
    setMessages([]);
    setExtractedText('');
    setAutoQA([]);
    setActiveTab('chat');
    setUploadProgress('');
    setIsTyping(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text);
  };

  return (
    <div className="app">
      <div className="container">
        <div className="header">
          <h1>🤖 DocMind AI</h1>
          <p>Upload ANY PDF — text, images, diagrams all supported!</p>
        </div>

        {!file || loading ? (
          <div className="upload-section">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf"
              onChange={handleFileUpload}
              style={{ display: 'none' }}
              id="file-upload"
              disabled={loading}
            />
            <label htmlFor="file-upload" className={`upload-box ${loading ? 'uploading' : ''}`}>
              {loading ? (
                <>
                  <Loader2 className="spinner" size={48} />
                  <h3>{uploadProgress || 'Processing...'}</h3>
                  <p>Please wait while we read your PDF...</p>
                </>
              ) : (
                <>
                  <div className="upload-icon"><Plus size={32} /></div>
                  <h3>Upload PDF Document</h3>
                  <p>Click to select a PDF file</p>
                  <small>✨ Powered by Groq — completely free!</small>
                </>
              )}
            </label>
          </div>
        ) : (
          <>
            <div className="file-info">
              <FileText size={20} />
              <span>{file.name}</span>
              <button onClick={handleClear} className="clear-btn">
                <Trash2 size={16} /> Clear
              </button>
            </div>

            <div className="tabs">
              <button className={`tab ${activeTab === 'chat' ? 'active' : ''}`} onClick={() => setActiveTab('chat')}>
                <MessageSquare size={16} /> Chat
              </button>
              <button className={`tab ${activeTab === 'auto-qa' ? 'active' : ''}`} onClick={() => setActiveTab('auto-qa')}>
                <Sparkles size={16} /> Auto Q&A ({autoQA.length})
              </button>
            </div>

            {activeTab === 'chat' ? (
              <>
                <div className="chat-area">
                  {messages.length === 0 && (
                    <div className="status-msg">
                      <span>📄 PDF ready! Ask me anything about it.</span>
                    </div>
                  )}
                  {messages.map((msg, idx) => (
                    <div key={idx} className={`message ${msg.role}`}>
                      <div className="message-content">{msg.content}</div>
                      {msg.role === 'assistant' && (
                        <button className="copy-btn" onClick={() => copyToClipboard(msg.content)}>
                          Copy
                        </button>
                      )}
                    </div>
                  ))}
                  {isTyping && (
                    <div className="message assistant">
                      <div className="typing-indicator">
                        <span></span><span></span><span></span>
                      </div>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>
                <div className="input-area">
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyPress={(e) => e.key === 'Enter' && handleSend()}
                    placeholder="Ask a question about your document..."
                    disabled={isTyping}
                  />
                  <button onClick={handleSend} disabled={isTyping || !input.trim()}>
                    <Send size={18} />
                  </button>
                </div>
              </>
            ) : (
              <div className="qa-area">
                {generatingQA ? (
                  <div className="generating">
                    <Loader2 className="spinner" size={40} />
                    <h3>Generating Q&A...</h3>
                    <p>{uploadProgress || 'Analyzing document with AI...'}</p>
                  </div>
                ) : autoQA.length > 0 ? (
                  autoQA.map((qa, idx) => (
                    <div key={idx} className="qa-card">
                      <div className="question">
                        <span className="q-number">Q{idx + 1}</span>
                        <h3>{qa.question}</h3>
                      </div>
                      <div className="answer">
                        <strong>Answer:</strong>
                        <p>{qa.answer}</p>
                        <button className="copy-btn" onClick={() => copyToClipboard(qa.answer)}>
                          Copy
                        </button>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="no-qa">
                    <Sparkles size={48} />
                    <h3>No Q&A Generated Yet</h3>
                    <p>Upload a PDF to generate questions!</p>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default App;
