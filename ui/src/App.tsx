import { Routes, Route } from "react-router-dom";
import Header from "./components/Header";
import Footer from "./components/Footer";
import { useAuth } from "./lib/auth";
import Home from "./pages/Home";
import HowItWorks from "./pages/HowItWorks";
import Participate from "./pages/Participate";
import Submissions from "./pages/Submissions";

export default function App() {
  const auth = useAuth();
  return (
    <div className="app">
      <Header auth={auth} />
      <main className="content">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/how-it-works" element={<HowItWorks />} />
          <Route path="/participate" element={<Participate />} />
          <Route path="/submissions" element={<Submissions auth={auth} />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </main>
      <Footer />
    </div>
  );
}
