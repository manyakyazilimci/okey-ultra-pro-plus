import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import '@fontsource-variable/fredoka';
import './styles.css';

// Sağ tık yalnızca oyunun kendi menüsü için; yazı kutusunda yapıştırma çalışsın diye serbest.
addEventListener('contextmenu', (e) => { if (!e.target.closest?.('input')) e.preventDefault(); });

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
