/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/precall.json`.
 */
export type Precall = {
  "address": "AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS",
  "metadata": {
    "name": "precall",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Bonded, hash-committed soccer calls settled against PREDICT pm-AMM markets"
  },
  "instructions": [
    {
      "name": "claimDesk",
      "discriminator": [
        25,
        172,
        236,
        153,
        94,
        254,
        249,
        219
      ],
      "accounts": [
        {
          "name": "desk",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "desk.authority",
                "account": "desk"
              }
            ]
          },
          "relations": [
            "call"
          ]
        },
        {
          "name": "call",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "destination",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "claimUnlocker",
      "discriminator": [
        4,
        69,
        179,
        204,
        66,
        232,
        53,
        244
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "call",
          "writable": true,
          "relations": [
            "unlock"
          ]
        },
        {
          "name": "unlock",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  108,
                  111,
                  99,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "call"
              },
              {
                "kind": "account",
                "path": "unlock.beneficiary",
                "account": "unlock"
              }
            ]
          }
        },
        {
          "name": "rentReceiver",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "destination",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "closeBackup",
      "discriminator": [
        39,
        155,
        229,
        95,
        93,
        228,
        20,
        216
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "backup"
          ]
        },
        {
          "name": "backup",
          "writable": true
        },
        {
          "name": "call",
          "relations": [
            "backup"
          ]
        }
      ],
      "args": []
    },
    {
      "name": "closeCall",
      "discriminator": [
        117,
        97,
        120,
        252,
        217,
        142,
        7,
        207
      ],
      "accounts": [
        {
          "name": "desk",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "desk.authority",
                "account": "desk"
              }
            ]
          },
          "relations": [
            "call"
          ]
        },
        {
          "name": "deskAuthority",
          "writable": true
        },
        {
          "name": "call",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "finalizeRecord",
      "docs": [
        "Copies the settled outcome into the record; permissionless; before close_call."
      ],
      "discriminator": [
        34,
        16,
        8,
        240,
        85,
        3,
        229,
        140
      ],
      "accounts": [
        {
          "name": "call",
          "relations": [
            "record"
          ]
        },
        {
          "name": "record",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  99,
                  111,
                  114,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "initBackup",
      "discriminator": [
        123,
        52,
        223,
        125,
        243,
        100,
        220,
        63
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "desk"
          ]
        },
        {
          "name": "desk",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "marketGroup"
        },
        {
          "name": "call",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  108,
                  108
                ]
              },
              {
                "kind": "account",
                "path": "desk"
              },
              {
                "kind": "account",
                "path": "marketGroup"
              }
            ]
          }
        },
        {
          "name": "backup",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  97,
                  99,
                  107,
                  117,
                  112
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": {
            "array": [
              "u8",
              24
            ]
          }
        }
      ]
    },
    {
      "name": "initConfig",
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "upgradeAuthority",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "insuranceVault",
          "docs": [
            "Insurance vault: owned by the config PDA. The program has no withdraw instruction for it."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  117,
                  114,
                  97,
                  110,
                  99,
                  101
                ]
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "program",
          "address": "AS2gzTNLXT29wiY5BJX56rfeMHJWpsj6XWd4qizJYEhS"
        },
        {
          "name": "programData"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "params",
          "type": {
            "defined": {
              "name": "configParams"
            }
          }
        }
      ]
    },
    {
      "name": "initDesk",
      "discriminator": [
        215,
        181,
        95,
        245,
        31,
        190,
        64,
        208
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "desk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "name",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "initRecord",
      "docs": [
        "Permanent public record of a call: the pm-AMM line at publish (before lock)."
      ],
      "discriminator": [
        222,
        131,
        107,
        128,
        18,
        146,
        125,
        43
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "desk"
          ]
        },
        {
          "name": "desk",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          },
          "relations": [
            "call"
          ]
        },
        {
          "name": "call"
        },
        {
          "name": "record",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  99,
                  111,
                  114,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "recordArgs"
            }
          }
        }
      ]
    },
    {
      "name": "initView",
      "docs": [
        "The web view copy ([\"view\", call]); written with write_backup, closed with close_backup."
      ],
      "discriminator": [
        106,
        17,
        207,
        153,
        213,
        218,
        191,
        110
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "desk"
          ]
        },
        {
          "name": "desk",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "marketGroup"
        },
        {
          "name": "call",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  108,
                  108
                ]
              },
              {
                "kind": "account",
                "path": "desk"
              },
              {
                "kind": "account",
                "path": "marketGroup"
              }
            ]
          }
        },
        {
          "name": "view",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  105,
                  101,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": {
            "array": [
              "u8",
              24
            ]
          }
        }
      ]
    },
    {
      "name": "observeResolution",
      "discriminator": [
        196,
        143,
        229,
        193,
        142,
        25,
        168,
        110
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "call",
          "writable": true
        },
        {
          "name": "marketGroup",
          "relations": [
            "call"
          ]
        }
      ],
      "args": []
    },
    {
      "name": "publishCall",
      "discriminator": [
        95,
        104,
        119,
        98,
        50,
        186,
        238,
        115
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "desk"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "desk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "marketGroup"
        },
        {
          "name": "call",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  108,
                  108
                ]
              },
              {
                "kind": "account",
                "path": "desk"
              },
              {
                "kind": "account",
                "path": "marketGroup"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "authorityToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "publishCallArgs"
            }
          }
        }
      ]
    },
    {
      "name": "reveal",
      "discriminator": [
        9,
        35,
        59,
        190,
        167,
        249,
        76,
        115
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "desk"
          ]
        },
        {
          "name": "desk",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          },
          "relations": [
            "call"
          ]
        },
        {
          "name": "call",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "outcome",
          "type": "u8"
        },
        {
          "name": "salt",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "reasoningSha256",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "setPaused",
      "discriminator": [
        91,
        60,
        125,
        192,
        176,
        225,
        166,
        218
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "paused",
          "type": "bool"
        }
      ]
    },
    {
      "name": "settle",
      "discriminator": [
        175,
        42,
        185,
        87,
        144,
        131,
        102,
        212
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "desk",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "desk.authority",
                "account": "desk"
              }
            ]
          },
          "relations": [
            "call"
          ]
        },
        {
          "name": "call",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        },
        {
          "name": "insuranceVault",
          "writable": true
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "unlock",
      "discriminator": [
        101,
        155,
        40,
        21,
        158,
        189,
        56,
        203
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "beneficiary"
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "desk",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "desk.authority",
                "account": "desk"
              }
            ]
          },
          "relations": [
            "call"
          ]
        },
        {
          "name": "call",
          "writable": true
        },
        {
          "name": "unlock",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  108,
                  111,
                  99,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "call"
              },
              {
                "kind": "account",
                "path": "beneficiary"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "payerToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "unlockFor",
      "docs": [
        "x402 bridge: the configured relayer pays on behalf of `beneficiary`."
      ],
      "discriminator": [
        64,
        51,
        66,
        35,
        168,
        0,
        42,
        250
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "beneficiary"
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "desk",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  115,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "desk.authority",
                "account": "desk"
              }
            ]
          },
          "relations": [
            "call"
          ]
        },
        {
          "name": "call",
          "writable": true
        },
        {
          "name": "unlock",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  108,
                  111,
                  99,
                  107
                ]
              },
              {
                "kind": "account",
                "path": "call"
              },
              {
                "kind": "account",
                "path": "beneficiary"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "call"
              }
            ]
          }
        },
        {
          "name": "usdcMint"
        },
        {
          "name": "payerToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "updateConfig",
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "params",
          "type": {
            "defined": {
              "name": "configParams"
            }
          }
        }
      ]
    },
    {
      "name": "writeBackup",
      "discriminator": [
        33,
        140,
        51,
        27,
        225,
        117,
        51,
        39
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "backup"
          ]
        },
        {
          "name": "backup",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "offset",
          "type": "u32"
        },
        {
          "name": "data",
          "type": "bytes"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "call",
      "discriminator": [
        62,
        231,
        169,
        58,
        154,
        150,
        83,
        196
      ]
    },
    {
      "name": "callRecord",
      "discriminator": [
        148,
        38,
        165,
        144,
        4,
        159,
        90,
        121
      ]
    },
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "desk",
      "discriminator": [
        33,
        28,
        147,
        6,
        226,
        158,
        166,
        73
      ]
    },
    {
      "name": "revealBackup",
      "discriminator": [
        17,
        252,
        118,
        111,
        221,
        106,
        50,
        72
      ]
    },
    {
      "name": "unlock",
      "discriminator": [
        187,
        122,
        21,
        254,
        7,
        157,
        241,
        10
      ]
    }
  ],
  "events": [
    {
      "name": "callPublished",
      "discriminator": [
        207,
        225,
        162,
        86,
        174,
        147,
        157,
        121
      ]
    },
    {
      "name": "callRevealed",
      "discriminator": [
        0,
        194,
        46,
        106,
        165,
        124,
        223,
        79
      ]
    },
    {
      "name": "callSettled",
      "discriminator": [
        240,
        201,
        54,
        197,
        132,
        33,
        150,
        213
      ]
    },
    {
      "name": "callUnlocked",
      "discriminator": [
        127,
        48,
        184,
        106,
        169,
        33,
        18,
        84
      ]
    },
    {
      "name": "claimed",
      "discriminator": [
        217,
        192,
        123,
        72,
        108,
        150,
        248,
        33
      ]
    },
    {
      "name": "resolutionObserved",
      "discriminator": [
        240,
        212,
        70,
        185,
        109,
        43,
        186,
        227
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "paused",
      "msg": "The program is paused for new calls and unlocks."
    },
    {
      "code": 6001,
      "name": "notAdmin",
      "msg": "Only the admin can do this."
    },
    {
      "code": 6002,
      "name": "resolverCannotOwnDesk",
      "msg": "The resolver key cannot own a desk."
    },
    {
      "code": 6003,
      "name": "gatesNotPassed",
      "msg": "Every gate must pass before a call can be published."
    },
    {
      "code": 6004,
      "name": "bondTooSmall",
      "msg": "The bond is below the minimum."
    },
    {
      "code": 6005,
      "name": "lockInPast",
      "msg": "Kickoff must be in the future."
    },
    {
      "code": 6006,
      "name": "badRevealDeadline",
      "msg": "The reveal deadline must be after kickoff and within the allowed window."
    },
    {
      "code": 6007,
      "name": "badConfidence",
      "msg": "Confidence must be between 0 and 10000 basis points."
    },
    {
      "code": 6008,
      "name": "wrongMarketOwner",
      "msg": "The market account is not owned by the pm-AMM program."
    },
    {
      "code": 6009,
      "name": "pmAmmLayoutChanged",
      "msg": "The pm-AMM account layout changed (discriminator or size mismatch); refusing to read it."
    },
    {
      "code": 6010,
      "name": "notThreeOutcomes",
      "msg": "The pm-AMM market must have exactly 3 outcomes (home, draw, away)."
    },
    {
      "code": 6011,
      "name": "marketAlreadyResolved",
      "msg": "The pm-AMM market is already resolved."
    },
    {
      "code": 6012,
      "name": "wrongResolutionAuthority",
      "msg": "The pm-AMM market's resolution authority is not the configured resolver."
    },
    {
      "code": 6013,
      "name": "marketEndsTooEarly",
      "msg": "The pm-AMM market must keep trading past kickoff for long enough."
    },
    {
      "code": 6014,
      "name": "callLocked",
      "msg": "This call is locked: kickoff has passed."
    },
    {
      "code": 6015,
      "name": "notRelayer",
      "msg": "Only the configured relayer can unlock on someone else's behalf."
    },
    {
      "code": 6016,
      "name": "beneficiaryMismatch",
      "msg": "The payer must be the beneficiary for a direct unlock."
    },
    {
      "code": 6017,
      "name": "revealWindowClosed",
      "msg": "Reveal is only allowed between kickoff and the reveal deadline."
    },
    {
      "code": 6018,
      "name": "alreadyRevealed",
      "msg": "The call was already revealed."
    },
    {
      "code": 6019,
      "name": "badOutcome",
      "msg": "Outcome index must be 0 (home), 1 (draw) or 2 (away)."
    },
    {
      "code": 6020,
      "name": "commitmentMismatch",
      "msg": "The reveal does not match the commitment."
    },
    {
      "code": 6021,
      "name": "marketNotResolved",
      "msg": "The pm-AMM market is not resolved yet."
    },
    {
      "code": 6022,
      "name": "alreadyObserved",
      "msg": "The resolution was already observed."
    },
    {
      "code": 6023,
      "name": "resolutionNotObserved",
      "msg": "The resolution has not been observed yet."
    },
    {
      "code": 6024,
      "name": "settlementDelayActive",
      "msg": "The settlement delay has not passed yet."
    },
    {
      "code": 6025,
      "name": "revealStillOpen",
      "msg": "The desk can still reveal; wait for the reveal deadline."
    },
    {
      "code": 6026,
      "name": "alreadySettled",
      "msg": "The call is already settled."
    },
    {
      "code": 6027,
      "name": "notSettled",
      "msg": "The call is not settled yet."
    },
    {
      "code": 6028,
      "name": "nothingToClaim",
      "msg": "Nothing to claim for this result."
    },
    {
      "code": 6029,
      "name": "alreadyClaimed",
      "msg": "Already claimed."
    },
    {
      "code": 6030,
      "name": "claimsOutstanding",
      "msg": "Not every claim has been made yet."
    },
    {
      "code": 6031,
      "name": "badPayoutParams",
      "msg": "Penalty must be at least 50% and the payout cap at most 100%."
    },
    {
      "code": 6032,
      "name": "deskCannotUnlock",
      "msg": "The desk cannot unlock its own call."
    },
    {
      "code": 6033,
      "name": "mathOverflow",
      "msg": "Arithmetic overflow."
    },
    {
      "code": 6034,
      "name": "backupOutOfRange",
      "msg": "Backup write is outside the ciphertext or empty."
    },
    {
      "code": 6035,
      "name": "notBackupAuthority",
      "msg": "Only the desk that wrote the backup can change or close it."
    },
    {
      "code": 6036,
      "name": "backupCallNotSettled",
      "msg": "The backup can be closed only after its call is settled or closed."
    },
    {
      "code": 6037,
      "name": "recordTooLate",
      "msg": "The call record must be written before the call locks."
    },
    {
      "code": 6038,
      "name": "badLine",
      "msg": "Market line prices must each be 1..=9999 bps and sum to 9000..=11000."
    },
    {
      "code": 6039,
      "name": "recordCallNotSettled",
      "msg": "The call record can be finalized only once the call is settled."
    }
  ],
  "types": [
    {
      "name": "call",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "desk",
            "type": "pubkey"
          },
          {
            "name": "marketGroup",
            "type": "pubkey"
          },
          {
            "name": "commitment",
            "docs": [
              "sha256(call_pubkey || outcome_index u8 || salt [32] || reasoning_sha256 [32])"
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "bond",
            "type": "u64"
          },
          {
            "name": "unlockPrice",
            "type": "u64"
          },
          {
            "name": "lockTs",
            "docs": [
              "Kickoff. Unlocks close here; reveal and desk positions open here."
            ],
            "type": "i64"
          },
          {
            "name": "revealDeadline",
            "type": "i64"
          },
          {
            "name": "gatesBitmap",
            "type": "u8"
          },
          {
            "name": "confidenceBps",
            "docs": [
              "The desk's stated probability for its selected outcome, in basis points."
            ],
            "type": "u16"
          },
          {
            "name": "revealed",
            "type": "bool"
          },
          {
            "name": "revealedOutcome",
            "type": "u8"
          },
          {
            "name": "reasoningSha256",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "resolvedOutcome",
            "docs": [
              "0..=2 decided leg, CANCELLED, or NO_OUTCOME until observed."
            ],
            "type": "u8"
          },
          {
            "name": "resolutionSeenTs",
            "type": "i64"
          },
          {
            "name": "result",
            "type": {
              "defined": {
                "name": "callResult"
              }
            }
          },
          {
            "name": "unlockCount",
            "type": "u32"
          },
          {
            "name": "totalUnlockPaid",
            "type": "u64"
          },
          {
            "name": "unlockerShare",
            "docs": [
              "Loss/NoReveal: bond share paid to each unlocker on top of their unlock payment."
            ],
            "type": "u64"
          },
          {
            "name": "insurancePaid",
            "docs": [
              "Loss/NoReveal: penalty + capped-out remainder + rounding dust sent to insurance at settle."
            ],
            "type": "u64"
          },
          {
            "name": "claimsDone",
            "type": "u32"
          },
          {
            "name": "deskClaimed",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "callPublished",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "desk",
            "type": "pubkey"
          },
          {
            "name": "marketGroup",
            "type": "pubkey"
          },
          {
            "name": "bond",
            "type": "u64"
          },
          {
            "name": "unlockPrice",
            "type": "u64"
          },
          {
            "name": "lockTs",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "callRecord",
      "docs": [
        "Permanent public record of a call (never closed). Written by the desk while the call is still",
        "open (the pm-AMM line at publish: three leg prices, market-reported by the desk and checkable",
        "against pm-AMM history), then completed by anyone once the call is settled, so the desk's",
        "record against the market line survives close_call. Holds no pick before the reveal."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "desk",
            "type": "pubkey"
          },
          {
            "name": "marketGroup",
            "type": "pubkey"
          },
          {
            "name": "kickoffTs",
            "type": "i64"
          },
          {
            "name": "publishedTs",
            "type": "i64"
          },
          {
            "name": "lineBps",
            "docs": [
              "pm-AMM prices of the home / draw / away legs when the call was published (bps)."
            ],
            "type": {
              "array": [
                "u16",
                3
              ]
            }
          },
          {
            "name": "confidenceBps",
            "type": "u16"
          },
          {
            "name": "bond",
            "type": "u64"
          },
          {
            "name": "unlockPrice",
            "type": "u64"
          },
          {
            "name": "label",
            "docs": [
              "UTF-8 \"Home v Away\", zero padded."
            ],
            "type": {
              "array": [
                "u8",
                64
              ]
            }
          },
          {
            "name": "eventId",
            "docs": [
              "ESPN event id, ASCII, zero padded."
            ],
            "type": {
              "array": [
                "u8",
                16
              ]
            }
          },
          {
            "name": "finalized",
            "type": "bool"
          },
          {
            "name": "revealedOutcome",
            "type": "u8"
          },
          {
            "name": "resolvedOutcome",
            "type": "u8"
          },
          {
            "name": "result",
            "docs": [
              "CallResult as u8: 0 None, 1 Win, 2 Loss, 3 NoReveal, 4 Void."
            ],
            "type": "u8"
          },
          {
            "name": "unlockCount",
            "type": "u32"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "callResult",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "none"
          },
          {
            "name": "win"
          },
          {
            "name": "loss"
          },
          {
            "name": "noReveal"
          },
          {
            "name": "void"
          }
        ]
      }
    },
    {
      "name": "callRevealed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "outcome",
            "type": "u8"
          },
          {
            "name": "reasoningSha256",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "callSettled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "result",
            "type": {
              "defined": {
                "name": "callResult"
              }
            }
          }
        ]
      }
    },
    {
      "name": "callUnlocked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "beneficiary",
            "type": "pubkey"
          },
          {
            "name": "payer",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "claimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "to",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "resolver",
            "type": "pubkey"
          },
          {
            "name": "relayer",
            "type": "pubkey"
          },
          {
            "name": "insuranceVault",
            "docs": [
              "Config-owned token account (PDA [b\"insurance\"]). No instruction withdraws from it."
            ],
            "type": "pubkey"
          },
          {
            "name": "usdcMint",
            "type": "pubkey"
          },
          {
            "name": "pmAmmProgram",
            "type": "pubkey"
          },
          {
            "name": "settlementDelaySecs",
            "type": "i64"
          },
          {
            "name": "revealWindowSecs",
            "docs": [
              "Longest allowed gap between kickoff and the reveal deadline."
            ],
            "type": "i64"
          },
          {
            "name": "minPostLockTradingSecs",
            "docs": [
              "The pm-AMM market must keep trading at least this long after kickoff (desk positions",
              "are only bought after kickoff)."
            ],
            "type": "i64"
          },
          {
            "name": "minBond",
            "type": "u64"
          },
          {
            "name": "penaltyBps",
            "docs": [
              "Share of a losing bond sent to the insurance vault at settle (>= MIN_PENALTY_BPS)."
            ],
            "type": "u16"
          },
          {
            "name": "payoutCapBps",
            "docs": [
              "Cap on each unlocker's bond share, as a fraction of what they paid (<= MAX_PAYOUT_CAP_BPS)."
            ],
            "type": "u16"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "configParams",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "resolver",
            "type": "pubkey"
          },
          {
            "name": "relayer",
            "type": "pubkey"
          },
          {
            "name": "pmAmmProgram",
            "type": "pubkey"
          },
          {
            "name": "settlementDelaySecs",
            "type": "i64"
          },
          {
            "name": "revealWindowSecs",
            "type": "i64"
          },
          {
            "name": "minPostLockTradingSecs",
            "type": "i64"
          },
          {
            "name": "minBond",
            "type": "u64"
          },
          {
            "name": "penaltyBps",
            "type": "u16"
          },
          {
            "name": "payoutCapBps",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "desk",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "calls",
            "type": "u32"
          },
          {
            "name": "wins",
            "type": "u32"
          },
          {
            "name": "losses",
            "type": "u32"
          },
          {
            "name": "voids",
            "type": "u32"
          },
          {
            "name": "totalBonded",
            "type": "u64"
          },
          {
            "name": "totalSlashed",
            "type": "u64"
          },
          {
            "name": "brierSumBps",
            "docs": [
              "Sum of per-call Brier scores in basis points (0 = perfect, 10000 = worst)."
            ],
            "type": "u64"
          },
          {
            "name": "brierN",
            "type": "u32"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "publishCallArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "commitment",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "bond",
            "type": "u64"
          },
          {
            "name": "unlockPrice",
            "type": "u64"
          },
          {
            "name": "lockTs",
            "type": "i64"
          },
          {
            "name": "revealDeadline",
            "type": "i64"
          },
          {
            "name": "gatesBitmap",
            "type": "u8"
          },
          {
            "name": "confidenceBps",
            "type": "u16"
          }
        ]
      }
    },
    {
      "name": "recordArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "lineBps",
            "type": {
              "array": [
                "u16",
                3
              ]
            }
          },
          {
            "name": "label",
            "type": {
              "array": [
                "u8",
                64
              ]
            }
          },
          {
            "name": "eventId",
            "type": {
              "array": [
                "u8",
                16
              ]
            }
          }
        ]
      }
    },
    {
      "name": "resolutionObserved",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "resolvedOutcome",
            "type": "u8"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "revealBackup",
      "docs": [
        "Encrypted off-machine copy of a call's reveal secret (outcome, salt, reasoning), written by",
        "the desk before it publishes. The program never sees the key and cannot read it; it only",
        "stores bytes and returns the rent once the call is settled or closed.",
        "Zero-copy: 8 KiB is too large to deserialize onto the BPF stack."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": {
              "array": [
                "u8",
                24
              ]
            }
          },
          {
            "name": "ciphertext",
            "type": {
              "array": [
                "u8",
                8208
              ]
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "unlock",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "beneficiary",
            "type": "pubkey"
          },
          {
            "name": "payer",
            "docs": [
              "Who paid (and gets the account rent back): the beneficiary, or the relayer for x402."
            ],
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    }
  ]
};
