import { generateKeyPairSync } from "node:crypto";
import forge from "node-forge";

/**
 * TEST-ONLY: creates a self-signed certificate and its key in memory for the
 * duration of a test run. Nothing is written to disk and ARCA never trusts it.
 */
export function createThrowawayCertificate(commonName = "arcamcp-test") {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const pkcs1 = privateKey.export({ type: "pkcs1", format: "pem" }).toString();

  const certificate = forge.pki.createCertificate();
  certificate.publicKey = forge.pki.publicKeyFromPem(publicKeyPem);
  certificate.serialNumber = "01";
  certificate.validity.notBefore = new Date(Date.now() - 60_000);
  certificate.validity.notAfter = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const subject = [
    { name: "countryName", value: "AR" },
    { name: "organizationName", value: "ArcaMCP tests" },
    { name: "commonName", value: commonName },
  ];
  certificate.setSubject(subject);
  certificate.setIssuer(subject);
  certificate.sign(forge.pki.privateKeyFromPem(pkcs1), forge.md.sha256.create());

  return {
    certificatePem: forge.pki.certificateToPem(certificate),
    privateKeyPem,
    publicKeyPem,
  };
}
