import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AgentGuardPage } from './pages/AgentGuardPage'

export function App() {
  return <BrowserRouter>
    <Routes>
      <Route path="/" element={<AgentGuardPage/>}/>
      <Route path="/agent" element={<AgentGuardPage/>}/>
      <Route path="*" element={<Navigate to="/" replace/>}/>
    </Routes>
  </BrowserRouter>
}
