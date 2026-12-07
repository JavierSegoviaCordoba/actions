package com.example;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

class CalculatorTest {
    @Test
    void sum() {
        assertEquals(3, new Calculator().sum(1, 2));
    }

    @Test
    @EnabledIfSystemProperty(named = "failingTest", matches = "true")
    void sumFails() {
        assertEquals(4, new Calculator().sum(1, 2));
    }

    @Disabled
    @Test
    void ignored() {
    }
}
