import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ClinicalLogin from "./ClinicalLogin.jsx";
import { SessionProvider } from "../../app/SessionContext.jsx";

vi.mock("../../services/index.js", () => ({
  loginClinicalUser: vi.fn().mockResolvedValue({ token: "t", name: "Dr. Sharma" }),
  logout: vi.fn(),
}));

describe("doctor view after a patient recording", () => {
  it("opens the requested report after sign-in", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[{ pathname: "/login/clinical", state: { next: "/clinical/assessments/a1" } }]}>
        <SessionProvider>
          <Routes>
            <Route path="/login/clinical" element={<ClinicalLogin />} />
            <Route path="/clinical/assessments/a1" element={<p>report a1</p>} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>
    );
    await user.type(screen.getByLabelText(/email/i), "dr@x.org");
    await user.type(screen.getByLabelText(/password/i), "pw");
    await user.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByText("report a1")).toBeInTheDocument();
  });
});
