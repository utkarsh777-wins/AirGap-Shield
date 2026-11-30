import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Studio } from './components/Studio'
import { AgentGuardPage } from './pages/AgentGuardPage'
import { BroadcastOutputPage } from './pages/BroadcastOutputPage'

export function App() {
  return <BrowserRouter>
    <Routes>
      <Route path="/" element={<Studio/>}/>
      <Route path="/studio" element={<Studio/>}/>
      <Route path="/agent" element={<AgentGuardPage/>}/>
      <Route path="/output" element={<BroadcastOutputPage/>}/>
      <Route path="*" element={<Navigate to="/" replace/>}/>
    </Routes>
  </BrowserRouter>
}
