import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";

// /join/:code  ->  remember the code, go to chat (or login first)
function JoinPage() {
  const { code } = useParams();
  const navigate = useNavigate();

  useEffect(() => {
    if (code) {
      localStorage.setItem("pendingInvite", code);
    }
    navigate(
      localStorage.getItem("token") ? "/chat" : "/login",
      { replace: true }
    );
  }, [code, navigate]);

  return (
    <div className="loading">
      <div className="loader" />
    </div>
  );
}

export default JoinPage;
