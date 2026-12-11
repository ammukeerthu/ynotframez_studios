(() => {
  const choices = document.querySelector("#phone-country-codes");
  const dialingCodes = new Set();
  const regions = new Intl.DisplayNames(["en"], { type: "region" });
  const countryCodesLoaded = fetch("/api/phone-country-codes")
    .then((response) => {
      if (!response.ok) throw new Error("Country codes unavailable");
      return response.json();
    })
    .then((codes) => {
      for (const [code, territories] of Object.entries(codes)) {
        dialingCodes.add(code);
        const label = territories.includes("001")
          ? "International service"
          : territories.map((region) => regions.of(region)).join(", ");
        choices.append(new Option(label, "+" + code));
      }
    })
    .catch(() => {
      // A country code can still be entered manually if the list is unavailable.
    });

  function fill(form, savedPhone) {
    const { phone_country_code: code, phone_number: number } = form.elements;
    const original = (savedPhone || "").trim();
    const compact = original.replace(/[ ().-]/g, "");
    if (/^\+[1-9][0-9]{2,14}$/.test(compact)) {
      const digits = compact.slice(1);
      code.value = "";
      number.value = compact;
      countryCodesLoaded.then(() => {
        if (code.value || number.value !== compact) return;
        const length = [1, 2, 3].find((size) => dialingCodes.has(digits.slice(0, size)));
        if (length) {
          code.value = "+" + digits.slice(0, length);
          number.value = digits.slice(length);
        } else {
          // Keep the complete number editable when metadata cannot be fetched.
          code.value = "+91";
        }
      });
      return;
    }
    const indianMobile = compact.match(/^(?:0|91)?([6-9][0-9]{9})$/);
    code.value = indianMobile || !original ? "+91" : "";
    number.value = indianMobile ? indianMobile[1] : original;
  }

  function read(data) {
    const number = String(data.get("phone_number") || "").trim();
    const code = String(data.get("phone_country_code") || "").trim();
    if (!number) return null;
    if (number.startsWith("+") || !code) return number;
    if (/^\+?91$/.test(code)) {
      const indianMobile = number.replace(/[ ().-]/g, "").match(/^(?:0|91)?([6-9][0-9]{9})$/);
      if (indianMobile) return "+91" + indianMobile[1];
    }
    return (code.startsWith("+") ? code : "+" + code) + " " + number;
  }

  window.YNFBookingPhone = { fill, read };
})();
