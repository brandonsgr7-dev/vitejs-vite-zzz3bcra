import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Config para Vite en Vercel/hosting estático.
// - base: './' asegura que los assets se resuelvan correctamente
//   incluso si la app no está en la raíz del dominio.
export default defineConfig({
  plugins: [react()],
  base: './'
})
