import { beforeEach, vi } from "vitest";
import { resetCatalogCaches } from "../catalogToolFactory.js";

const mockStore = vi.hoisted(() => {
  const electronicBilling = {
    createVoucher: vi.fn(),
    createNextVoucher: vi.fn(),
    getSalesPoints: vi.fn(),
    getVoucherTypes: vi.fn(),
    getConceptTypes: vi.fn(),
    getDocumentTypes: vi.fn(),
    getAliquotTypes: vi.fn(),
    getCurrenciesTypes: vi.fn(),
    getOptionsTypes: vi.fn(),
    getTaxTypes: vi.fn(),
    getLastVoucher: vi.fn(),
    getVoucherInfo: vi.fn(),
    getExchangeRate: vi.fn(),
    getTaxConditionTypes: vi.fn(),
    getServerStatus: vi.fn(),
  };

  return {
    config: {
      AFIP_PRODUCTION: true,
      CUIT: "20123456789",
    },
    electronicBilling,
  };
});

// The direct ARCA client: tools call its WSFEv1 methods, never the network in tests.
vi.mock("../../services/arca/client.js", () => ({
  default: mockStore.electronicBilling,
}));

vi.mock("../../config.js", () => ({
  default: mockStore.config,
}));

export const getMocks = () => mockStore;

export const parseContent = (response: { content: Array<{ text: string }> }, index = 0) =>
  JSON.parse(response.content[index].text);

// Factura C (monotributo) válida: no discrimina IVA, por lo que ImpIVA=0 y el
// subtotal (ImpNeto) coincide con ImpTotal.
export const voucherCore = {
  PtoVta: 1,
  CbteTipo: 11,
  Concepto: 1,
  DocTipo: 99,
  CbteFch: "20260614",
  ImpTotal: 121,
  ImpTotConc: 0,
  ImpNeto: 121,
  ImpOpEx: 0,
  ImpIVA: 0,
  ImpTrib: 0,
  MonId: "PES",
  MonCotiz: 1,
  CondicionIVAReceptorId: 5,
};

export const voucherParams = {
  ...voucherCore,
  CantReg: 1,
  CbteDesde: 10,
  CbteHasta: 10,
};

beforeEach(() => {
  vi.clearAllMocks();
  resetCatalogCaches();
  mockStore.config.AFIP_PRODUCTION = true;
  mockStore.config.CUIT = "20123456789";
});
