// Маска телефона для форм. Если есть список стран, код и формат берутся из него.
(() => {
  const formats = {
    "+7": { areaLength: 3, length: 10, example: "(999) 123-45-67" },
    "+375": { areaLength: 2, length: 9, example: "(29) 123-45-67" }
  };

  const format = (digits, code) => {
    const { areaLength, length } = formats[code];
    const local = digits.slice(0, length);
    const subscriber = local.slice(areaLength);
    let out = "(" + local.slice(0, areaLength);
    if (subscriber) out += ") " + subscriber.slice(0, 3);
    if (subscriber.length > 3) out += "-" + subscriber.slice(3, 5);
    if (subscriber.length > 5) out += "-" + subscriber.slice(5, 7);
    return out;
  };

  const digitsOf = (value, code) => {
    const entered = value.trim();
    const national = entered.startsWith(code) ? entered.slice(code.length) : entered;
    const digits = national.replace(/\D/g, "");
    if (code === "+7" && /^[78]\d{10}$/.test(digits)) return digits.slice(1);
    if (code === "+375" && /^375\d{9}$/.test(digits)) return digits.slice(3);
    return digits;
  };

  document.querySelectorAll('input[type="tel"]:not([data-international-phone])').forEach(input => {
    const country = document.getElementById(input.dataset.phoneCountry || "");
    const code = () => country?.value || "+7";
    const updatePlaceholder = () => {
      input.placeholder = country ? formats[code()].example : "Телефон";
    };
    const displayNumber = digits => {
      if (!country) return code() + " " + format(digits, code());
      return digits ? format(digits, code()) : "";
    };
    let previousDigits = "";

    updatePlaceholder();
    input.setAttribute("inputmode", "tel");
    input.addEventListener("focus", () => { if (!input.value) input.value = displayNumber(""); });
    input.addEventListener("blur", () => { if (!digitsOf(input.value, code())) input.value = ""; });
    country?.addEventListener("change", () => {
      previousDigits = "";
      updatePlaceholder();
      input.value = "";
    });

    input.addEventListener("input", event => {
      const entered = input.value.trim();
      if (country && entered.startsWith("+")) {
        const enteredCode = Object.keys(formats).find(prefix => entered.startsWith(prefix));
        if (!enteredCode) return;
        country.value = enteredCode;
        updatePlaceholder();
      }

      let digits = digitsOf(input.value, code()).slice(0, formats[code()].length);
      // При удалении разделителя удаляется предыдущая цифра.
      if (event.inputType === "deleteContentBackward" && digits === previousDigits) {
        digits = digits.slice(0, -1);
      }
      input.value = displayNumber(digits);
      previousDigits = digits;
    });
  });
})();
